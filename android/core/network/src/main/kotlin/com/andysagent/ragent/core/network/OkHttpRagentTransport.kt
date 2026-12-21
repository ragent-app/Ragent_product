package com.andysagent.ragent.core.network

import com.andysagent.ragent.core.protocol.ErrorResponseDto
import com.andysagent.ragent.core.protocol.ProtocolCodec
import com.andysagent.ragent.core.protocol.SessionEventDto
import com.andysagent.ragent.core.protocol.WebSocketPushDto
import com.andysagent.ragent.core.p2p.P2PHttpRequest
import com.andysagent.ragent.core.p2p.P2PHttpResponse
import com.andysagent.ragent.core.p2p.P2PIceCarrier
import com.andysagent.ragent.core.p2p.P2PProtocol
import com.andysagent.ragent.core.p2p.P2PRequestTimeoutException
import com.andysagent.ragent.core.p2p.P2PSession
import com.andysagent.ragent.core.model.RuntimeConnectionState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.serializer
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.BufferedSink
import okio.Buffer
import okio.ByteString
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Only fixed categories reach logs; exception text may contain private data. */
internal fun carrierFailureCategory(error: Throwable): String = when (error.message) {
    "P2P transport closed" -> "transport_closed"
    "DataChannel is null", "DataChannel is not open", "DataChannel closed while sending request" -> "channel_unavailable"
    "P2P request timed out", "P2P stream request timed out" -> "request_timeout"
    "Invalid P2P response stream" -> "invalid_response_stream"
    else -> "other"
}

internal fun networkFailureCategory(error: Throwable): String {
    val causes = generateSequence<Throwable>(error) { it.cause }.take(8).toList()
    return when {
        causes.any { it is java.net.UnknownHostException } -> "UnknownHostException"
        causes.any { it is java.net.SocketTimeoutException } -> "SocketTimeoutException"
        causes.any { it is java.net.ConnectException } -> "ConnectException"
        causes.any { it is javax.net.ssl.SSLException } -> "SSLException"
        causes.any { it is java.net.SocketException } -> "SocketException"
        else -> "IOException"
    }
}

private fun carrierHeaders(request: ApiRequest): MutableMap<String, String> = request.headers.toMutableMap().apply {
    if (keys.none { it.equals("Content-Type", ignoreCase = true) }) {
        val type = request.contentType ?: when {
            request.bodyBytes != null -> "application/octet-stream"
            request.bodySource != null -> "application/octet-stream"
            request.body != null -> "application/json"
            else -> null
        }
        if (type != null) put("Content-Type", type)
    }
}

private fun recordCarrierFailure(kind: String, failure: Throwable, isOpen: Boolean) {
    // Android's mockable JVM jar can reject Log calls; diagnostics must never
    // change request handling on either runtime.
    runCatching { android.util.Log.w("Ragent.Carrier", "$kind failure=${carrierFailureCategory(failure)} open=$isOpen") }
}

class OkHttpRagentTransport(
    private val endpointProvider: () -> String,
    private val credentialProvider: () -> String?,
    private val client: OkHttpClient = defaultClient(),
    private val codec: ProtocolCodec = ProtocolCodec(),
    private val onAuthenticationRequired: (() -> Unit)? = null,
    /** Bound computer traffic cannot fall back to direct HTTP after carrier loss. */
    private val requireVerifiedCarrier: Boolean = false,
    private val credentialRejectionHandler: CredentialRejectionHandler? = null,
    private val onCarrierUnavailable: ((P2PSession?) -> Unit)? = null,
    private val allowRelativeStreaming: Boolean = false,
    private val onDirectSocketReconnect: (() -> Unit)? = null,
    private val onDirectSocketUnavailable: (() -> Unit)? = null,
    private val requestAdmission: ((ApiRequest) -> Boolean)? = null,
    private val onCarrierSuspect: ((P2PSession) -> Unit)? = null,
) : RagentTransport {
    private val invalidationEvents = MutableSharedFlow<InvalidationHint>(
        extraBufferCapacity = 64,
        onBufferOverflow = BufferOverflow.DROP_OLDEST,
    )
    private val socketScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mutableConnectionState = MutableStateFlow(RuntimeConnectionState.Disconnected)
    private val mutableActiveCarrier = MutableStateFlow(ActiveCarrier.None)
    private val mutableCarrierSupportsPushInvalidations = MutableStateFlow(false)
    private var reconnectJob: Job? = null
    private var reconnectAttempt = 0
    @Volatile private var closeRequested = true
    private var webSocket: WebSocket? = null
    private val p2pSession = AtomicReference<P2PSession?>(null)
    private val turnSession = TurnSessionSlot()
    private val carrierInvalidationLock = Any()
    private var p2pInvalidationJob: Job? = null
    private var turnInvalidationJob: Job? = null
    private var p2pCarrierJob: Job? = null
    private var turnCarrierJob: Job? = null
    private val recoveryRequested = java.util.concurrent.atomic.AtomicBoolean(false)

    override val invalidations: Flow<InvalidationHint> = invalidationEvents.asSharedFlow()
    override val connectionState: StateFlow<RuntimeConnectionState> = mutableConnectionState.asStateFlow()
    override val activeCarrier: StateFlow<ActiveCarrier> = mutableActiveCarrier.asStateFlow()
    override val carrierSupportsPushInvalidations: StateFlow<Boolean> = mutableCarrierSupportsPushInvalidations.asStateFlow()
    override val requiresEventPolling: Boolean
        get() = requireVerifiedCarrier || hasOpenCarrier() || endpointProvider().trimEnd('/').isBlank()

    private fun refreshActiveCarrier() {
        val state = mutableConnectionState.value
        if (state == RuntimeConnectionState.AuthenticationRequired) {
            mutableActiveCarrier.value = ActiveCarrier.None
            mutableCarrierSupportsPushInvalidations.value = false
            return
        }
        val p2p = p2pSession.get()?.takeIf { it.isOpen }
        val turn = turnSession.get()?.takeIf { it.isOpen }
        mutableActiveCarrier.value = when {
            p2p != null -> when (p2p.resolvedCarrier.value) {
                P2PIceCarrier.Turn -> ActiveCarrier.Turn
                P2PIceCarrier.P2P, P2PIceCarrier.Unknown -> ActiveCarrier.P2P
            }
            turn != null -> when (turn.resolvedCarrier.value) {
                P2PIceCarrier.P2P -> ActiveCarrier.P2P
                P2PIceCarrier.Turn, P2PIceCarrier.Unknown -> ActiveCarrier.Turn
            }
            state == RuntimeConnectionState.Connected && !requireVerifiedCarrier && endpointProvider().trimEnd('/').isNotBlank() ->
                ActiveCarrier.Direct
            else -> ActiveCarrier.None
        }
        mutableCarrierSupportsPushInvalidations.value = when {
            p2p != null -> p2p.supportsPushInvalidations
            turn != null -> turn.supportsPushInvalidations
            else -> false
        }
    }

    private fun startCarrierInvalidationCollector(isTurn: Boolean, session: P2PSession) {
        synchronized(carrierInvalidationLock) {
            if (isTurn) {
                turnInvalidationJob?.cancel()
                turnCarrierJob?.cancel()
            } else {
                p2pInvalidationJob?.cancel()
                p2pCarrierJob?.cancel()
            }
            val job = socketScope.launch(start = CoroutineStart.UNDISPATCHED) {
                session.invalidations.collect { raw ->
                    val current = if (isTurn) turnSession.get() else p2pSession.get()
                    if (current === session) {
                        refreshActiveCarrier()
                        parseInvalidation(raw)
                    }
                }
            }
            val carrierJob = socketScope.launch(start = CoroutineStart.UNDISPATCHED) {
                session.resolvedCarrier.collect {
                    val current = if (isTurn) turnSession.get() else p2pSession.get()
                    if (current === session) {
                        refreshActiveCarrier()
                    }
                }
            }
            if (isTurn) {
                turnInvalidationJob = job
                turnCarrierJob = carrierJob
            } else {
                p2pInvalidationJob = job
                p2pCarrierJob = carrierJob
            }
        }
    }

    private fun stopCarrierInvalidationCollector(isTurn: Boolean) {
        synchronized(carrierInvalidationLock) {
            if (isTurn) {
                turnInvalidationJob?.cancel()
                turnInvalidationJob = null
                turnCarrierJob?.cancel()
                turnCarrierJob = null
            } else {
                p2pInvalidationJob?.cancel()
                p2pInvalidationJob = null
                p2pCarrierJob?.cancel()
                p2pCarrierJob = null
            }
        }
    }

    fun updateCarrierConnectionState(state: RuntimeConnectionState) {
        if (hasOpenCarrier()) closeInvalidationSocketForCarrier()
        // A queued supervisor notification cannot revive a closed carrier.
        mutableConnectionState.value = if (requireVerifiedCarrier && state == RuntimeConnectionState.Connected && !hasOpenCarrier()) {
            RuntimeConnectionState.Connecting
        } else state
        refreshActiveCarrier()
    }

    fun setP2PSession(session: P2PSession) {
        p2pSession.getAndSet(session)?.takeIf { it !== session }?.close()
        recoveryRequested.set(false)
        startCarrierInvalidationCollector(isTurn = false, session = session)
        refreshActiveCarrier()
    }

    fun clearP2PSession(session: P2PSession? = null) {
        val cleared = if (session == null) {
            p2pSession.getAndSet(null) != null
        } else {
            p2pSession.compareAndSet(session, null)
        }
        if (cleared || session == null) {
            stopCarrierInvalidationCollector(isTurn = false)
        }
        refreshActiveCarrier()
    }

    fun setTurnSession(session: P2PSession) {
        turnSession.replace(session, drain = false)
        recoveryRequested.set(false)
        startCarrierInvalidationCollector(isTurn = true, session = session)
        refreshActiveCarrier()
    }

    fun handoffTurnSession(session: P2PSession) {
        turnSession.replace(session, drain = true)
        recoveryRequested.set(false)
        startCarrierInvalidationCollector(isTurn = true, session = session)
        refreshActiveCarrier()
    }

    fun clearTurnSession(session: P2PSession? = null) {
        turnSession.clear(session)
        if (turnSession.get() == null) {
            stopCarrierInvalidationCollector(isTurn = true)
        }
        refreshActiveCarrier()
    }

    private fun hasOpenCarrier(): Boolean = p2pSession.get()?.isOpen == true || turnSession.get()?.isOpen == true

    override fun markAuthenticationRequired() {
        mutableConnectionState.value = RuntimeConnectionState.AuthenticationRequired
        refreshActiveCarrier()
    }

    // The host can spend ten minutes in npm. Use the same budget for
    // initial setup over HTTP and a paired connection, unless the caller
    // already supplied a tighter deadline.
    private fun ApiRequest.effectiveTimeoutMs(): Long? = timeoutMs ?: HARNESS_INSTALL_TIMEOUT_MS.takeIf {
        method.equals("POST", ignoreCase = true) && HARNESS_INSTALL_PATH.matches(path.substringBefore('?'))
    }

    override suspend fun execute(request: ApiRequest): ApiResponse = withContext(Dispatchers.IO) {
        if (requestAdmission?.invoke(request) == false) throw IOException("Local runtime identity has not been verified")
        val endpoint = endpointProvider().trimEnd('/')
        // Signed asset uploads may target storage outside the Ragent server.
        // They must use the URL and headers returned by the upload intent;
        // stripping the host and sending them over a peer/TURN control-plane
        // session would upload to the wrong origin. Relative API paths remain
        // governed by the server bootstrap -> TURN-first -> P2P upgrade lock.
        val serverRelativeRequest = !request.path.startsWith("http://") && !request.path.startsWith("https://")
        if (request.bodySource != null && serverRelativeRequest && (!allowRelativeStreaming || requireVerifiedCarrier)) {
            throw ApiException(0, "STREAMING_BODY_REQUIRES_HTTP", "Streaming uploads require a direct HTTP destination", retryable = false)
        }
        if (serverRelativeRequest) {
            p2pSession.get()?.takeIf { it.isOpen }?.let { return@withContext executeViaP2P(request, it) }
            turnSession.acquire()?.let { carrier ->
                try { return@withContext executeViaTurn(request, carrier) }
                finally { turnSession.release(carrier) }
            }
            if (requireVerifiedCarrier) {
                reportUnavailableCarrier(null)
                throw ApiException(0, "CARRIER_UNAVAILABLE", "The computer is reconnecting", retryable = true)
            }
        }
        if (endpoint.isBlank() && serverRelativeRequest) {
            throw IOException("No verified TURN/P2P carrier is available")
        }
        val url = if (request.path.startsWith("http://") || request.path.startsWith("https://")) request.path else "$endpoint${request.path}"
        val builder = Request.Builder().url(url)
        request.headers.forEach { (name, value) -> builder.header(name, value) }
        val attemptedCredential = if (serverRelativeRequest) credentialProvider()?.takeIf { it.isNotBlank() } else null
        if (serverRelativeRequest) {
            attemptedCredential?.let { builder.header("Authorization", "Bearer $it") }
            request.requestId?.let { builder.header("X-Ragent-Request-Id", it) }
            request.idempotencyKey?.let { builder.header("Idempotency-Key", it) }
        }
        require(listOfNotNull(request.bodyBytes, request.body, request.bodySource).size <= 1) {
            "An API request may have only one body source"
        }
        val rawBody = request.bodySource?.let { StreamingRequestBody(it, request.contentType) }
            ?: request.bodyBytes?.toRequestBody(
                (request.contentType ?: "application/octet-stream").toMediaType(),
            ) ?: request.body?.toRequestBody(request.contentType?.toMediaType() ?: JSON_MEDIA_TYPE)
        val body = if (rawBody != null && request.onBodyBytesWritten != null)
            ProgressRequestBody(rawBody, request.onBodyBytesWritten) else rawBody
        when (request.method.uppercase()) {
            "GET" -> builder.get()
            "POST" -> builder.post(body ?: EMPTY_BODY)
            "PUT" -> builder.put(body ?: EMPTY_BODY)
            "PATCH" -> builder.patch(body ?: EMPTY_BODY)
            "DELETE" -> if (body == null) builder.delete() else builder.delete(body)
            else -> builder.method(request.method.uppercase(), body)
        }
        try {
            val apiResponse = executeHttpCancellable(builder.build(), request.effectiveTimeoutMs(), request.rawDownload, request.maxResponseBytes)
            if (!apiResponse.isSuccessful && !(request.rawDownload && apiResponse.statusCode in 300..399)) throw apiResponse.toApiException(codec)
            apiResponse
        } catch (error: ApiException) {
            currentCoroutineContext().ensureActive()
            throw if (serverRelativeRequest && !request.isolateCredentialFailure) handleAuthenticationFailure(error, attemptedCredential) else error
        } catch (error: IOException) {
            currentCoroutineContext().ensureActive()
            // Exception messages can contain arbitrary credentials, URLs and
            // response data. Expose only a fixed, non-user-controlled category.
            val diagnostic = networkFailureCategory(error)
            throw ApiException(0, "NETWORK_ERROR", "Network request failed ($diagnostic)", retryable = true)
        }
    }

    /** Direct HTTP uses a single streamed response; verified carriers use bounded ranges. */
    internal suspend fun downloadDirectAsset(
        path: String, destination: java.io.File, expectedSize: Long?, expectedSha256: String?,
        maxBytes: Long?, onProgress: (Long, Long?) -> Unit,
    ): Boolean {
        if (requireVerifiedCarrier || hasOpenCarrier()) return false
        val endpoint = endpointProvider().trimEnd('/')
        if (endpoint.isBlank()) return false
        if (requestAdmission?.invoke(ApiRequest("GET", path)) == false) throw IOException("Local runtime identity has not been verified")
        val initial = Request.Builder().url("$endpoint$path").header("Accept-Encoding", "identity")
        val attemptedCredential = credentialProvider()?.takeIf { it.isNotBlank() }
        attemptedCredential?.let { initial.header("Authorization", "Bearer $it") }
        val downloadClient = client.newBuilder().followRedirects(false).followSslRedirects(false).build()
        val externalRedirect = java.util.concurrent.atomic.AtomicBoolean(false)
        try { suspendCancellableCoroutine<Unit> { continuation ->
            val currentCall = AtomicReference<okhttp3.Call?>()
            continuation.invokeOnCancellation { currentCall.get()?.cancel() }
            fun enqueue(request: Request, redirected: Boolean) {
                val call = downloadClient.newCall(request)
                currentCall.set(call)
                if (!continuation.isActive) { call.cancel(); return }
                call.enqueue(object : okhttp3.Callback {
                    override fun onFailure(call: okhttp3.Call, e: IOException) {
                        if (continuation.isActive) continuation.resumeWithException(ApiException(0, "NETWORK_ERROR", "Network request failed", retryable = true))
                    }
                    override fun onResponse(call: okhttp3.Call, response: okhttp3.Response) {
                        try {
                            response.use { reply ->
                                if (reply.code in 300..399 && !redirected) {
                                    val location = reply.header("Location") ?: throw IOException("Missing asset redirect")
                                    val uri = java.net.URI(location)
                                    if (!uri.scheme.equals("https", true) || uri.host.isNullOrBlank() || uri.userInfo != null || uri.fragment != null)
                                        throw IOException("Invalid asset redirect")
                                    externalRedirect.set(true)
                                    enqueue(Request.Builder().url(location).header("Accept-Encoding", "identity").get().build(), true)
                                    return
                                }
                                if (reply.code != 200) throw ApiException(reply.code, null, "Asset download failed", headers = reply.headers.toMap())
                                val body = reply.body ?: throw IOException("Missing asset body")
                                val length = body.contentLength().takeIf { it >= 0L }
                                if (expectedSize != null && length != null && length != expectedSize) throw IOException("Asset size mismatch")
                                if (maxBytes != null && length != null && length > maxBytes) throw IOException("Asset exceeds size limit")
                                val digest = MessageDigest.getInstance("SHA-256")
                                var written = 0L
                                destination.outputStream().buffered().use { output ->
                                    body.byteStream().use { input ->
                                        val buffer = ByteArray(64 * 1024)
                                        while (true) {
                                            if (!continuation.isActive) throw IOException("Asset download cancelled")
                                            val count = input.read(buffer)
                                            if (count < 0) break
                                            written += count
                                            if (maxBytes != null && written > maxBytes) throw IOException("Asset exceeds size limit")
                                            output.write(buffer, 0, count); digest.update(buffer, 0, count)
                                            onProgress(written, length ?: expectedSize)
                                        }
                                    }
                                }
                                if (length != null && written != length || expectedSize != null && written != expectedSize) throw IOException("Asset size mismatch")
                                if (expectedSha256 != null && digest.digest().joinToString("") { "%02x".format(it) } != expectedSha256.lowercase())
                                    throw IOException("Asset digest mismatch")
                                if (continuation.isActive) continuation.resume(Unit) else destination.delete()
                            }
                        } catch (error: Exception) {
                            destination.delete()
                            if (continuation.isActive) continuation.resumeWithException(error)
                        }
                    }
                })
            }
            enqueue(initial.get().build(), false)
        } } catch (error: ApiException) {
            currentCoroutineContext().ensureActive()
            throw if (externalRedirect.get()) error else handleAuthenticationFailure(error, attemptedCredential)
        }
        return true
    }

    /** Keep cancellation attached until the whole response body has been read. */
    private suspend fun executeHttpCancellable(request: Request, timeoutMs: Long? = null, rawDownload: Boolean = false, maxResponseBytes: Long? = null): ApiResponse = suspendCancellableCoroutine { continuation ->
        val isUploadChunk = request.method == "PATCH"
            && request.url.encodedPath.matches(Regex("/api/assets/[^/]+/upload"))
        val isAccountAsr = request.url.encodedPath.endsWith("/v1/owner-auth/account/asr/transcriptions")
        val customTimeoutMs = timeoutMs?.takeIf { it > 0L }
        val requestClient = when {
            isUploadChunk -> client.newBuilder()
                .readTimeout(UPLOAD_CHUNK_HTTP_TIMEOUT_MS, TimeUnit.MILLISECONDS)
                .writeTimeout(UPLOAD_CHUNK_HTTP_TIMEOUT_MS, TimeUnit.MILLISECONDS)
                .apply { if (customTimeoutMs != null) callTimeout(customTimeoutMs, TimeUnit.MILLISECONDS) }
                .build()
            isAccountAsr -> client.newBuilder()
                .readTimeout(ACCOUNT_ASR_READ_TIMEOUT_MS, TimeUnit.MILLISECONDS)
                .callTimeout(ACCOUNT_ASR_CALL_TIMEOUT_MS, TimeUnit.MILLISECONDS)
                .apply { if (customTimeoutMs != null) callTimeout(customTimeoutMs, TimeUnit.MILLISECONDS) }
                .build()
            customTimeoutMs != null -> client.newBuilder()
                .apply {
                    val path = request.url.encodedPath
                    if (request.method == "POST" && (HARNESS_INSTALL_PATH.containsMatchIn(path) ||
                        (path.endsWith("/turn") && path.contains("/api/responsibilities/voice/sessions/")))) {
                        readTimeout(customTimeoutMs, TimeUnit.MILLISECONDS)
                    }
                }
                .callTimeout(customTimeoutMs, TimeUnit.MILLISECONDS)
                .build()
            else -> client
        }
        val call = (if (rawDownload) requestClient.newBuilder().followRedirects(false).followSslRedirects(false).build() else requestClient).newCall(request)
        continuation.invokeOnCancellation { call.cancel() }
        call.enqueue(object : okhttp3.Callback {
            override fun onFailure(call: okhttp3.Call, error: IOException) {
                continuation.resumeWithException(error)
            }

            override fun onResponse(call: okhttp3.Call, response: okhttp3.Response) {
                try {
                    val result = response.use {
                        readBoundedHttpResponse(it.code, it.headers.toMap(), it.body, rawDownload, maxResponseBytes)
                    }
                    continuation.resume(result)
                } catch (error: Exception) {
                    continuation.resumeWithException(error)
                }
            }
        })
    }

    private suspend fun executeViaP2P(request: ApiRequest, session: P2PSession): ApiResponse {
        val path = request.path.takeIf { it.startsWith("/") } ?: runCatching {
            val uri = java.net.URI(request.path)
            buildString {
                append(uri.rawPath?.takeIf { it.isNotBlank() } ?: "/")
                uri.rawQuery?.let { append('?').append(it) }
            }
        }.getOrNull() ?: throw ApiException(0, "P2P_REQUEST_INVALID", "P2P request path is invalid", retryable = false)
        val headers = carrierHeaders(request)
        val attemptedCredential = credentialProvider()?.takeIf { it.isNotBlank() }
        attemptedCredential?.let { headers["Authorization"] = "Bearer $it" }
        request.requestId?.let { headers["X-Ragent-Request-Id"] = it }
        request.idempotencyKey?.let { headers["Idempotency-Key"] = it }
        val result = executeCarrierRequest(session, request, P2PHttpRequest(
            // Business IDs (for example android:UUID) stay in headers/body.
            // Each carrier attempt needs an independent, frame-safe correlation ID.
            id = java.util.UUID.randomUUID().toString(),
            method = request.method.uppercase(),
            path = path,
            headers = headers,
            bodyBase64 = carrierBody(request, path),
        )).getOrElse { failure ->
            if (failure is kotlinx.coroutines.CancellationException) throw failure
            recordCarrierFailure("p2p", failure, session.isOpen)
            if (failure !is P2PRequestTimeoutException || !session.isOpen) reportUnavailableCarrier(session)
            else onCarrierSuspect?.invoke(session)
            throw ApiException(0, "P2P_NETWORK_ERROR", "P2P request failed", retryable = true)
        }
        val remoteError = result.error
        if (remoteError != null) {
            throw ApiException(0, "P2P_REMOTE_ERROR", remoteError,
                retryable = isRetryableUploadLocalFailure(request, remoteError))
        }
        val response = decodeCarrierResponse(result, request.rawDownload, request.maxResponseBytes)
        if (!response.isSuccessful && !(request.rawDownload && response.statusCode in 300..399)) {
            val error = response.toApiException(codec)
            throw if (request.isolateCredentialFailure) error else handleAuthenticationFailure(error, attemptedCredential)
        }
        return response
    }

    private suspend fun executeViaTurn(request: ApiRequest, session: P2PSession): ApiResponse {
        val path = request.path.takeIf { it.startsWith("/") } ?: runCatching {
            val uri = java.net.URI(request.path)
            buildString {
                append(uri.rawPath?.takeIf { it.isNotBlank() } ?: "/")
                uri.rawQuery?.let { append('?').append(it) }
            }
        }.getOrNull() ?: throw ApiException(0, "TURN_REQUEST_INVALID", "TURN request path is invalid", retryable = false)
        val headers = carrierHeaders(request)
        val attemptedCredential = credentialProvider()?.takeIf { it.isNotBlank() }
        attemptedCredential?.let { headers["Authorization"] = "Bearer $it" }
        request.requestId?.let { headers["X-Ragent-Request-Id"] = it }
        request.idempotencyKey?.let { headers["Idempotency-Key"] = it }
        val result = executeCarrierRequest(session, request, P2PHttpRequest(
            // Business IDs (for example android:UUID) stay in headers/body.
            // Each carrier attempt needs an independent, frame-safe correlation ID.
            id = java.util.UUID.randomUUID().toString(),
            method = request.method.uppercase(),
            path = path,
            headers = headers,
            bodyBase64 = carrierBody(request, path),
        )).getOrElse { failure ->
            if (failure is kotlinx.coroutines.CancellationException) throw failure
            recordCarrierFailure("turn", failure, session.isOpen)
            // A slow business response does not by itself prove that the TURN
            // carrier is dead. Wake the non-destructive liveness probe immediately.
            if (failure !is P2PRequestTimeoutException || !session.isOpen) reportUnavailableCarrier(session)
            else onCarrierSuspect?.invoke(session)
            throw ApiException(0, "TURN_NETWORK_ERROR", "TURN request failed", retryable = true)
        }
        val remoteError = result.error
        if (remoteError != null) {
            throw ApiException(0, "TURN_REMOTE_ERROR", remoteError,
                retryable = isRetryableUploadLocalFailure(request, remoteError))
        }
        val response = decodeCarrierResponse(result, request.rawDownload, request.maxResponseBytes)
        if (!response.isSuccessful && !(request.rawDownload && response.statusCode in 300..399)) {
            val error = response.toApiException(codec)
            throw if (request.isolateCredentialFailure) error else handleAuthenticationFailure(error, attemptedCredential)
        }
        return response
    }

    /** Route only resumable attachment PATCH bodies through the bounded body
     * stream. Older peers fall back inside requestStream; injectable sessions
     * without that API fall back before any request is sent. */
    private suspend fun executeCarrierRequest(session: P2PSession, request: ApiRequest,
        wire: P2PHttpRequest): Result<P2PHttpResponse> {
        val bytes = request.bodyBytes
        val hash = request.headers.entries.firstOrNull { it.key.equals("X-Ragent-Upload-Sha256", true) }?.value
        val assetChunk = request.method.equals("PATCH", true) &&
            wire.path.substringBefore('?').matches(Regex("^/api/assets/fasset_[a-f0-9]{24}/upload$"))
        val timeoutMs = request.effectiveTimeoutMs()?.takeIf { it > 0L }
        if (!assetChunk || bytes == null || hash == null || !hash.matches(Regex("^[a-f0-9]{64}$"))) {
            return if (timeoutMs != null) session.request(wire, timeoutMs) else session.request(wire)
        }
        val result = session.requestStream(wire.copy(bodyBase64 = ""), bytes.size.toLong(), hash,
            openBody = { bytes.inputStream() })
        return if (result.exceptionOrNull() is UnsupportedOperationException) {
            val fallbackWire = wire.copy(bodyBase64 = P2PProtocol.encodeBody(bytes))
            if (timeoutMs != null) session.request(fallbackWire, timeoutMs) else session.request(fallbackWire)
        } else result
    }

    private fun carrierBody(request: ApiRequest, path: String): String {
        val hash = request.headers.entries.firstOrNull { it.key.equals("X-Ragent-Upload-Sha256", true) }?.value
        if (request.method.equals("PATCH", true) && request.bodyBytes != null &&
            path.substringBefore('?').matches(Regex("^/api/assets/fasset_[a-f0-9]{24}/upload$")) &&
            hash?.matches(Regex("^[a-f0-9]{64}$")) == true) return ""
        return request.bodyBytes?.let(P2PProtocol::encodeBody) ?: request.body?.let(P2PProtocol::encodeBody) ?: ""
    }

    private fun isRetryableUploadLocalFailure(request: ApiRequest, error: String): Boolean {
        if (error !in setOf("asset_upload_local_timeout", "asset_upload_local_transport")) return false
        val path = request.path.substringBefore('?')
        return (request.method.equals("PATCH", true) && path.matches(Regex("^/api/assets/fasset_[a-f0-9]{24}/upload$"))) ||
            (request.method.equals("GET", true) && path.matches(Regex("^/api/assets/fasset_[a-f0-9]{24}/upload-checkpoint$")))
    }

    private fun reportUnavailableCarrier(failed: P2PSession?) {
        if (mutableConnectionState.value == RuntimeConnectionState.AuthenticationRequired) return
        if (failed == null && hasOpenCarrier()) return
        if (failed != null && turnSession.get() !== failed && p2pSession.get() !== failed) return
        if (recoveryRequested.compareAndSet(false, true)) {
            mutableConnectionState.value = RuntimeConnectionState.Reconnecting
            refreshActiveCarrier()
            onCarrierUnavailable?.invoke(failed)
        }
        // This is a recovery signal only. The failed business request is never replayed here.
    }

    override fun connectInvalidationSocket() {
        if (hasOpenCarrier()) {
            closeInvalidationSocketForCarrier()
            mutableConnectionState.value = RuntimeConnectionState.Connected
            refreshActiveCarrier()
            return
        }
        if (requireVerifiedCarrier) return
        if (endpointProvider().trimEnd('/').isBlank()) return
        val endpoint = endpointProvider().trimEnd('/')
        if (endpoint.isBlank()) {
            mutableConnectionState.value = RuntimeConnectionState.Error
            refreshActiveCarrier()
            return
        }
        closeRequested = false
        reconnectAttempt = 0
        reconnectJob?.cancel()
        webSocket?.cancel()
        openInvalidationSocket(endpoint)
    }

    private fun openInvalidationSocket(endpoint: String) {
        if (closeRequested) return
        val wsUrl = when {
            endpoint.startsWith("https://") -> "wss://${endpoint.removePrefix("https://")}/ws"
            endpoint.startsWith("http://") -> "ws://${endpoint.removePrefix("http://")}/ws"
            else -> {
                mutableConnectionState.value = RuntimeConnectionState.Error
                refreshActiveCarrier()
                return
            }
        }
        mutableConnectionState.value = if (reconnectAttempt == 0) {
            RuntimeConnectionState.Connecting
        } else {
            RuntimeConnectionState.Reconnecting
        }
        refreshActiveCarrier()
        val attemptedCredential = credentialProvider()?.takeIf { it.isNotBlank() }
        val request = Request.Builder().url(wsUrl).apply {
            attemptedCredential?.let { header("Authorization", "Bearer $it") }
        }.build()
        val socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: okhttp3.Response) {
                if (webSocket !== this@OkHttpRagentTransport.webSocket) return
                reconnectAttempt = 0
                mutableConnectionState.value = RuntimeConnectionState.Connected
                refreshActiveCarrier()
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (webSocket === this@OkHttpRagentTransport.webSocket && !hasOpenCarrier()) parseInvalidation(text)
            }
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                if (webSocket === this@OkHttpRagentTransport.webSocket && !hasOpenCarrier()) parseInvalidation(bytes.utf8())
            }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: okhttp3.Response?) {
                if (webSocket !== this@OkHttpRagentTransport.webSocket) return
                if (response != null && requiresAuthentication(response)) {
                    onDirectSocketUnavailable?.invoke()
                    socketScope.launch {
                        requireAuthentication(attemptedCredential,
                            stillCurrent = { webSocket === this@OkHttpRagentTransport.webSocket },
                            onInvalidated = { invalidationEvents.tryEmit(InvalidationHint("authentication_required")) })
                    }
                    return
                }
                invalidationEvents.tryEmit(InvalidationHint("connection_failed"))
                scheduleReconnect(endpoint)
            }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (webSocket !== this@OkHttpRagentTransport.webSocket) return
                invalidationEvents.tryEmit(InvalidationHint("connection_closed"))
                if (closeRequested) {
                    mutableConnectionState.value = RuntimeConnectionState.Disconnected
                    refreshActiveCarrier()
                } else scheduleReconnect(endpoint)
            }
        })
        webSocket = socket
    }

    private fun closeInvalidationSocketForCarrier() {
        closeRequested = true
        reconnectJob?.cancel()
        reconnectJob = null
        val socket = webSocket
        webSocket = null
        socket?.cancel()
    }

    private suspend fun handleAuthenticationFailure(error: ApiException, attemptedCredential: String?): ApiException {
        currentCoroutineContext().ensureActive()
        if (!requiresAuthentication(error)) return error
        if (requireAuthentication(attemptedCredential)) return error
        // The rejected credential was replaced or the target changed while
        // this request was in flight. A stale 401 must not make the UI ask to
        // pair a newly renewed device again.
        return ApiException(0, "CARRIER_UNAVAILABLE", "The computer is reconnecting", retryable = true)
    }

    private suspend fun requireAuthentication(attemptedCredential: String?, stillCurrent: () -> Boolean = { true }, onInvalidated: () -> Unit = {}): Boolean {
        var applied = false
        val invalidate = {
            if (stillCurrent()) {
                applied = true
                mutableConnectionState.value = RuntimeConnectionState.AuthenticationRequired
                refreshActiveCarrier()
                onAuthenticationRequired?.invoke()
                onInvalidated()
            }
        }
        if (credentialRejectionHandler != null) credentialRejectionHandler.reject(attemptedCredential, stillCurrent, invalidate)
        else if (credentialProvider()?.takeIf { it.isNotBlank() } == attemptedCredential) invalidate()
        return applied
    }

    private fun requiresAuthentication(error: ApiException): Boolean =
        error.statusCode == 401 || (error.statusCode == 403 && error.code == "DEVICE_REVOKED")

    private fun requiresAuthentication(response: okhttp3.Response): Boolean {
        if (response.code == 401) return true
        if (response.code != 403) return false
        val error = runCatching {
            codec.decode(serializer<ErrorResponseDto>(), response.peekBody(MAX_ERROR_BODY_BYTES).string())
        }.getOrNull()
        return error?.code == "DEVICE_REVOKED"
    }

    private fun scheduleReconnect(endpoint: String) {
        if (closeRequested || reconnectJob?.isActive == true) return
        onDirectSocketUnavailable?.invoke()
        mutableConnectionState.value = RuntimeConnectionState.Reconnecting
        refreshActiveCarrier()
        val delayMs = minOf(30_000L, 1_000L shl reconnectAttempt.coerceAtMost(5))
        reconnectAttempt += 1
        reconnectJob = socketScope.launch {
            delay(delayMs)
            if (!closeRequested) {
                if (onDirectSocketReconnect != null) onDirectSocketReconnect.invoke()
                else openInvalidationSocket(endpoint)
            }
        }
    }

    override suspend fun close() {
        closeRequested = true
        reconnectJob?.cancel()
        reconnectJob = null
        webSocket?.close(1000, "client closed")
        webSocket = null
        stopCarrierInvalidationCollector(isTurn = false)
        stopCarrierInvalidationCollector(isTurn = true)
        turnSession.closeAll()
        p2pSession.getAndSet(null)?.close()
        mutableConnectionState.value = RuntimeConnectionState.Disconnected
        refreshActiveCarrier()
    }

    private fun parseInvalidation(body: String) {
        runCatching {
            val value = codec.decode(serializer<WebSocketPushDto>(), body)
            val events = value.events
            invalidationEvents.tryEmit(InvalidationHint(value.type, value.sessionId, events))
        }.onFailure {
            invalidationEvents.tryEmit(InvalidationHint("protocol_error"))
        }
    }

    private fun ApiResponse.toApiException(codec: ProtocolCodec): ApiException {
        val parsed = runCatching { codec.decode(serializer<ErrorResponseDto>(), body) }.getOrNull()
        val bodyRetrySec = parsed?.retryAfterSeconds?.takeIf { it > 0 }?.let { it.toLong() * 1_000L }
        val resolvedRetryAfterMs = listOfNotNull(retryAfterDelayMs(), bodyRetrySec).maxOrNull()
        return ApiException(
            statusCode = statusCode,
            code = parsed?.code,
            message = parsed?.error?.takeIf { it.isNotBlank() } ?: "Ragent request failed ($statusCode)",
            retryAfterMs = resolvedRetryAfterMs,
            headers = headers,
            recoveryAction = parsed?.recoveryAction?.takeIf { it.isNotBlank() },
        )
    }

    companion object {
        private const val HARNESS_INSTALL_TIMEOUT_MS = 630_000L
        private val HARNESS_INSTALL_PATH = Regex("/api/harnesses/[^/]+/(?:install|upgrade)$")
        internal const val MAX_HTTP_RESPONSE_BYTES = 64L * 1024L * 1024L
        internal const val MAX_CARRIER_RESPONSE_BYTES = 24 * 1024 * 1024
        private const val UPLOAD_CHUNK_HTTP_TIMEOUT_MS = 165_000L
        private const val ACCOUNT_ASR_READ_TIMEOUT_MS = 45_000L
        private const val ACCOUNT_ASR_CALL_TIMEOUT_MS = 60_000L
        private const val MAX_ERROR_BODY_BYTES = 64L * 1024L
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        private val EMPTY_BODY = "".toRequestBody(JSON_MEDIA_TYPE)

        private fun defaultClient(): OkHttpClient = SharedOkHttpClient.newBuilder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .pingInterval(30, TimeUnit.SECONDS)
            .build()
    }
}

internal fun readBoundedHttpResponse(statusCode: Int, headers: Map<String, String>, body: okhttp3.ResponseBody?, rawDownload: Boolean = false, maxResponseBytes: Long? = null): ApiResponse {
    val limit = minOf(OkHttpRagentTransport.MAX_HTTP_RESPONSE_BYTES, if (statusCode in 200..299) maxResponseBytes ?: Long.MAX_VALUE else Long.MAX_VALUE)
    val length = body?.contentLength() ?: 0L
    if (length > limit)
        throw IOException("HTTP response exceeded the client size limit")
    val buffer = Buffer()
    val source = body?.source()
    var total = 0L
    if (source != null) {
        while (true) {
            val read = source.read(buffer, 16 * 1024L)
            if (read < 0) break
            total += read
            if (total > limit)
                throw IOException("HTTP response exceeded the client size limit")
        }
    }
    val bytes = buffer.readByteArray()
    return if (!rawDownload && isTextResponse(body?.contentType()?.toString()))
        ApiResponse(statusCode, bytes.toString(Charsets.UTF_8), headers)
    else ApiResponse(statusCode, "", headers, bytes)
}

private fun isTextResponse(contentType: String?): Boolean {
    val type = contentType?.substringBefore(';')?.trim()?.lowercase() ?: return true
    return type.startsWith("text/") || type == "application/json" || type.endsWith("+json")
        || type == "application/xml" || type.endsWith("+xml") || type == "application/x-www-form-urlencoded"
}

private fun decodeCarrierResponse(result: P2PHttpResponse, rawDownload: Boolean = false, maxResponseBytes: Long? = null): ApiResponse {
    val limit = minOf(OkHttpRagentTransport.MAX_CARRIER_RESPONSE_BYTES.toLong(), if (result.status in 200..299) maxResponseBytes ?: Long.MAX_VALUE else Long.MAX_VALUE)
    val bytes = result.rawBodyBytes ?: run {
        val maximumBase64Characters = ((limit + 2L) / 3L) * 4L
        if (result.bodyBase64.length.toLong() > maximumBase64Characters) throw IOException("Carrier response exceeded the client size limit")
        P2PProtocol.decodeBody(result.bodyBase64)
    }
    if (bytes.size.toLong() > limit) throw IOException("Carrier response exceeded the client size limit")
    return if (!rawDownload && isTextResponse(result.headers.entries.firstOrNull { it.key.equals("Content-Type", true) }?.value))
        ApiResponse(result.status, bytes.toString(Charsets.UTF_8), result.headers)
    else ApiResponse(result.status, "", result.headers, bytes)
}

private class StreamingRequestBody(
    private val source: ApiRequestBodySource,
    private val mediaType: String?,
) : RequestBody() {
    override fun contentType() = mediaType?.toMediaType()
    override fun contentLength(): Long = source.sizeBytes
    override fun writeTo(sink: BufferedSink) {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(64 * 1024)
        var total = 0L
        source.openStream().buffered(buffer.size).use { input ->
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                if (read == 0) continue
                total += read
                if (total > source.sizeBytes) throw IOException("Streaming request exceeded its declared size")
                digest.update(buffer, 0, read)
                sink.write(buffer, 0, read)
            }
        }
        val actualHash = digest.digest().joinToString("") { "%02x".format(it) }
        if (total != source.sizeBytes || actualHash != source.sha256)
            throw IOException("Streaming request differs from its verified file descriptor")
    }
}
