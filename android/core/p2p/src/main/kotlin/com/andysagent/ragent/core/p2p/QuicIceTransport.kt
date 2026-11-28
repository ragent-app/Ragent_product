package com.andysagent.ragent.core.p2p

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.BufferedSink
import java.io.IOException
import java.io.InputStream
import java.io.InterruptedIOException
import java.net.Proxy
import java.net.SocketTimeoutException
import java.security.MessageDigest
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import kotlin.coroutines.resume

/**
 * [P2PSession] backed by the Go `pion/ice/v4` + `quic-go` native engine (`ragent-quic-p2p.aar`)
 * and its authenticated loopback HTTP bridge (`http://127.0.0.1:<port>` + `X-Ragent-Bridge-Token`).
 */
class QuicIceTransport(
    private val candidate: P2PCandidate,
    private val sharedHttpClient: OkHttpClient = defaultSharedClient,
    private val engineFactory: QuicEngineFactory = GomobileQuicEngine.Factory,
    private val connectTimeoutMs: Long = DEFAULT_CONNECT_TIMEOUT_MS,
    private val requestTimeoutMs: Long = DEFAULT_REQUEST_TIMEOUT_MS,
) : P2PSession {

    companion object {
        const val DEFAULT_CONNECT_TIMEOUT_MS = 20_000L
        const val DEFAULT_REQUEST_TIMEOUT_MS = 60_000L
        private const val LARGE_REQUEST_TIMEOUT_MS = 180_000L
        private const val MAX_STREAM_BODY_BYTES = 64L * 1024L * 1024L
        private const val MAX_PENDING_OUTBOUND_SIGNALS = 256
        private const val BRIDGE_TOKEN_HEADER = "X-Ragent-Bridge-Token"
        private val EMPTY_BODY = ByteArray(0).toRequestBody(null)
        private val SHA256_HEX_REGEX = Regex("^[a-f0-9]{64}$")
        private val HANDOFF_ID_REGEX = Regex("^[a-f0-9]{32}$")
        private val ASSET_UPLOAD_PATH_REGEX = Regex("^/api/assets/fasset_[a-f0-9]{24}/upload$")

        private val defaultSharedClient: OkHttpClient by lazy {
            OkHttpClient.Builder().build()
        }
    }

    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private val stateLock = Any()
    private val outboundSignalLock = Any()
    private var signalingReady = false
    private val pendingOutboundSignals = ArrayDeque<String>()
    private val iceRestartMutex = Mutex()
    private val activeCalls: MutableSet<Call> = Collections.newSetFromMap(ConcurrentHashMap())

    private val bridgeBaseClient: OkHttpClient = sharedHttpClient.newBuilder()
        .proxy(Proxy.NO_PROXY)
        .followRedirects(false)
        .followSslRedirects(false)
        .cache(null)
        .retryOnConnectionFailure(false)
        .connectTimeout(5_000L, TimeUnit.MILLISECONDS)
        .readTimeout(requestTimeoutMs.coerceAtLeast(1L), TimeUnit.MILLISECONDS)
        .writeTimeout(requestTimeoutMs.coerceAtLeast(1L), TimeUnit.MILLISECONDS)
        .callTimeout(requestTimeoutMs.coerceAtLeast(1L), TimeUnit.MILLISECONDS)
        .build()

    @Volatile private var engine: QuicNativeEngine? = null
    @Volatile private var signaling: P2PSignalingClient? = null
    @Volatile private var connectStarted = false
    @Volatile private var closeNotified = false
    @Volatile private var connectFailure: String? = null
    @Volatile private var handoffOfferId: String? = null

    private val connectedDeferred = CompletableDeferred<String>()

    @Volatile private var unexpectedCloseListener: ((String) -> Unit)? = null
    @Volatile private var carrierSuspectListener: (() -> Unit)? = null
    @Volatile private var carrierHandoffListener: ((Long, String) -> Unit)? = null

    @Volatile override var isOpen: Boolean = false
        private set

    private val successfulResponses = AtomicLong(0L)
    override val successfulResponseGeneration: Long get() = successfulResponses.get()

    @Volatile internal var nanoClock: () -> Long = System::nanoTime
    private val lastInboundFrameNanos = AtomicLong(0L)
    private val inboundFrames = AtomicLong(0L)
    override val inboundFrameGeneration: Long get() = inboundFrames.get()
    override val lastInboundFrameElapsedMs: Long
        get() {
            if (inboundFrames.get() == 0L) return Long.MAX_VALUE
            return ((nanoClock() - lastInboundFrameNanos.get()).coerceAtLeast(0L)) / 1_000_000L
        }

    override val supportsKeepaliveProbe: Boolean = true
    override val supportsPushInvalidations: Boolean = true
    override val supportsIceRestart: Boolean = true

    private val invalidationEvents = MutableSharedFlow<String>(
        extraBufferCapacity = 64,
        onBufferOverflow = BufferOverflow.DROP_OLDEST,
    )
    override val invalidations: Flow<String> = invalidationEvents.asSharedFlow()

    private val mutableResolvedCarrier = MutableStateFlow(P2PIceCarrier.Unknown)
    override val resolvedCarrier: StateFlow<P2PIceCarrier> = mutableResolvedCarrier.asStateFlow()

    private val signalingCallback = object : P2PSignalingClient.SignalingCallback {
        override fun onAnswer(sdp: String) = Unit
        override fun onIceCandidate(candidate: String, sdpMid: String?, sdpMLineIndex: Int) = Unit

        override fun onCarrierHandoffRequested(timeoutMs: Long, handoffId: String) {
            carrierHandoffListener?.invoke(timeoutMs, handoffId)
        }

        override fun onQuicAnswer(payloadJson: String) {
            runCatching { engine?.handleSignal(payloadJson) }
                .onFailure { error ->
                    if (!isOpen && !closeNotified) {
                        failConnection("Failed to handle quic_answer: ${error.message ?: error.javaClass.simpleName}")
                    }
                }
        }

        override fun onQuicRestartAnswer(payloadJson: String) {
            runCatching { engine?.handleSignal(payloadJson) }
        }

        override fun onQuicCandidate(payloadJson: String) {
            runCatching { engine?.handleSignal(payloadJson) }
        }

        override fun onError(error: String) {
            if (!isOpen && !closeNotified) failConnection(error)
        }
    }

    private val engineListener = object : QuicEngineListener {
        override fun onOutboundSignal(jsonMsg: String) {
            val shouldSendNow = synchronized(outboundSignalLock) {
                if (closeNotified) return
                if (!signalingReady) {
                    if (pendingOutboundSignals.size < MAX_PENDING_OUTBOUND_SIGNALS) {
                        pendingOutboundSignals.addLast(jsonMsg)
                    }
                    return
                }
                true
            }
            if (!shouldSendNow) return
            val sent = signaling?.sendSignal(jsonMsg) == true
            if (!sent && !isOpen && !closeNotified) {
                failConnection("Unable to send QUIC signal")
            }
        }

        override fun onConnected(carrier: String) {
            if (closeNotified) return
            updateCarrier(carrier)
            connectedDeferred.complete(carrier)
        }

        override fun onCarrierChanged(carrier: String) {
            if (!closeNotified) updateCarrier(carrier)
        }

        override fun onSuspect() {
            if (isOpen && !closeNotified) carrierSuspectListener?.invoke()
        }

        override fun onClosed(reason: String) {
            val normalized = reason.ifBlank { "closed" }
            if (connectFailure == null) connectFailure = normalized
            connectedDeferred.completeExceptionally(IllegalStateException(normalized))
            notifyUnexpectedClose(normalized)
        }

        override fun onInvalidation(jsonPayload: String) {
            if (closeNotified) return
            recordInboundActivity()
            invalidationEvents.tryEmit(jsonPayload)
        }
    }

    override fun setUnexpectedCloseListener(listener: ((String) -> Unit)?) {
        unexpectedCloseListener = listener
    }

    override fun setCarrierSuspectListener(listener: (() -> Unit)?) {
        carrierSuspectListener = listener
    }

    override fun setCarrierHandoffListener(listener: ((Long, String) -> Unit)?) {
        carrierHandoffListener = listener
    }

    override fun configureHandoffOffer(handoffId: String): Boolean {
        if (!handoffId.matches(HANDOFF_ID_REGEX) || isOpen || closeNotified) return false
        handoffOfferId = handoffId
        return true
    }

    override fun suspendSignalingForHandoff(): Boolean {
        if (!isOpen || closeNotified) return false
        val current = signaling ?: return false
        current.close()
        return isOpen && !closeNotified
    }

    override suspend fun resumeSignalingAfterHandoff(): Boolean {
        if (!isOpen || closeNotified) return false
        val current = signaling ?: return false
        return try {
            current.connect()
            if (!isOpen || closeNotified) {
                current.close()
                false
            } else {
                true
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            false
        }
    }

    override suspend fun connect(): Result<Unit> {
        return try {
            val rejectReason = synchronized(stateLock) {
                when {
                    closeNotified -> "P2P transport closed"
                    isOpen -> null
                    connectStarted -> "QUIC connection already in progress"
                    else -> {
                        connectStarted = true
                        null
                    }
                }
            }
            if (rejectReason != null) return Result.failure(IllegalStateException(rejectReason))
            if (isOpen) return Result.success(Unit)

            val connectStartNanos = nanoClock()
            val sig = P2PSignalingClient(
                signalingBaseUrl = candidate.signalingUrl,
                roomId = candidate.roomId,
                secret = candidate.secret,
                callback = signalingCallback,
                scope = scope,
                sharedClient = sharedHttpClient,
            )
            val createdEngine = engineFactory.create(buildConfigJson(), engineListener)
            synchronized(stateLock) {
                if (closeNotified) {
                    runCatching { createdEngine.close() }
                    runCatching { sig.close() }
                    throw IllegalStateException(connectFailure ?: "P2P transport closed")
                }
                signaling = sig
                engine = createdEngine
            }

            val sigDeferred = scope.async(Dispatchers.IO) { sig.connect() }
            val startDeferred = scope.async(Dispatchers.IO) { createdEngine.start() }

            sigDeferred.await()
            if (closeNotified) {
                throw IllegalStateException(connectFailure ?: "P2P transport closed")
            }

            // Drain any outbound signals emitted while signaling was still connecting
            // in strict FIFO order before exposing signalingReady = true to Go callbacks.
            while (true) {
                val nextBatch = synchronized(outboundSignalLock) {
                    if (closeNotified) return@synchronized null
                    if (pendingOutboundSignals.isEmpty()) {
                        signalingReady = true
                        emptyList()
                    } else {
                        pendingOutboundSignals.toList().also { pendingOutboundSignals.clear() }
                    }
                } ?: throw IllegalStateException(connectFailure ?: "P2P transport closed")
                if (nextBatch.isEmpty()) break
                for (buffered in nextBatch) {
                    if (!sig.sendSignal(buffered) && !isOpen && !closeNotified) {
                        throw IllegalStateException("Unable to send buffered QUIC signal")
                    }
                }
            }

            startDeferred.await()

            val connectedCarrier = withTimeoutOrNull(connectTimeoutMs.coerceAtLeast(1L)) {
                connectedDeferred.await()
            } ?: throw IllegalStateException("QUIC connect timed out after ${connectTimeoutMs}ms")

            val baseUrl = createdEngine.bridgeBaseUrl()
            val token = createdEngine.bridgeToken()
            check(baseUrl.startsWith("http://127.0.0.1:") && token.isNotBlank()) {
                "QUIC loopback bridge is unavailable"
            }

            val established = synchronized(stateLock) {
                if (closeNotified || connectFailure != null) false
                else {
                    isOpen = true
                    true
                }
            }
            check(established) { connectFailure ?: "QUIC connection closed during setup" }
            updateCarrier(connectedCarrier.ifBlank { runCatching { createdEngine.carrier() }.getOrDefault("") })
            val elapsedMs = ((nanoClock() - connectStartNanos).coerceAtLeast(0L)) / 1_000_000L
            val resolved = mutableResolvedCarrier.value.name.lowercase()
            runCatching {
                android.util.Log.i("Ragent.QuicIce", "connected carrier=$resolved elapsedMs=$elapsedMs")
            }
            Result.success(Unit)
        } catch (cancelled: CancellationException) {
            close()
            currentCoroutineContext().ensureActive()
            Result.failure(IllegalStateException(connectFailure ?: "P2P transport closed", cancelled))
        } catch (error: Exception) {
            close()
            Result.failure(error)
        }
    }

    override suspend fun request(request: P2PHttpRequest): Result<P2PHttpResponse> =
        request(request, timeoutMs = requestTimeoutMs)

    override suspend fun request(request: P2PHttpRequest, timeoutMs: Long?): Result<P2PHttpResponse> {
        val effectiveTimeoutMs = timeoutMs?.takeIf { it > 0L } ?: requestTimeoutMs.coerceAtLeast(1L)
        val rawBody = if (request.bodyBase64.isEmpty()) {
            null
        } else {
            try {
                P2PProtocol.decodeBody(request.bodyBase64)
            } catch (error: Exception) {
                return Result.failure(error)
            }
        }
        val mediaType = headerIgnoreCase(request.headers, "Content-Type")?.toMediaTypeOrNull()
        val body = rawBody?.toRequestBody(mediaType)
        return executeBridgeCall(request, body, effectiveTimeoutMs)
    }

    override suspend fun requestStream(
        request: P2PHttpRequest,
        totalBytes: Long,
        sha256: String,
        openBody: () -> InputStream,
        onProgress: (sentBytes: Long, totalBytes: Long) -> Unit,
    ): Result<P2PHttpResponse> {
        if (!isOpen || closeNotified) {
            return Result.failure(IllegalStateException("P2P transport closed"))
        }
        if (request.bodyBase64.isNotEmpty() ||
            totalBytes !in 1..MAX_STREAM_BODY_BYTES ||
            !sha256.matches(SHA256_HEX_REGEX)
        ) {
            return Result.failure(IllegalArgumentException("Invalid streamed P2P request body"))
        }
        val isAssetChunk = request.method.equals("PATCH", ignoreCase = true) &&
            request.path.substringBefore('?').matches(ASSET_UPLOAD_PATH_REGEX)
        val timeoutMs = if (isAssetChunk) {
            maxOf(LARGE_REQUEST_TIMEOUT_MS, minOf(900_000L, totalBytes * 600_000L / (1024L * 1024L)))
        } else {
            maxOf(requestTimeoutMs.coerceAtLeast(1L), LARGE_REQUEST_TIMEOUT_MS)
        }
        val mediaType = headerIgnoreCase(request.headers, "Content-Type")?.toMediaTypeOrNull()
        val streamingBody = object : RequestBody() {
            override fun contentType() = mediaType
            override fun contentLength(): Long = totalBytes
            override fun isOneShot(): Boolean = true
            override fun writeTo(sink: BufferedSink) {
                val digest = MessageDigest.getInstance("SHA-256")
                val buffer = ByteArray(64 * 1024)
                var sentBytes = 0L
                openBody().buffered(buffer.size).use { input ->
                    while (true) {
                        if (closeNotified || !isOpen) throw IOException("P2P transport closed")
                        val count = input.read(buffer)
                        if (count < 0) break
                        if (count == 0) continue
                        if (sentBytes + count > totalBytes) {
                            throw IOException("Streamed request body exceeded its declared length")
                        }
                        digest.update(buffer, 0, count)
                        sink.write(buffer, 0, count)
                        sentBytes += count
                        runCatching { onProgress(sentBytes, totalBytes) }
                    }
                }
                val actualSha256 = digest.digest().joinToString("") { "%02x".format(it) }
                if (sentBytes != totalBytes || actualSha256 != sha256) {
                    throw IOException("Streamed request body does not match its declared digest")
                }
            }
        }
        return executeBridgeCall(request, streamingBody, timeoutMs)
    }

    override suspend fun probeLiveness(timeoutMs: Long): Boolean {
        if (timeoutMs <= 0L || !isOpen || closeNotified) return false
        val currentEngine = engine ?: return false
        val alive = withContext(Dispatchers.IO) {
            runCatching { currentEngine.probeLiveness(timeoutMs) }.getOrDefault(false)
        }
        if (alive && !closeNotified) {
            recordInboundActivity()
        }
        return alive
    }

    override suspend fun restartIce(timeoutMs: Long): Boolean {
        if (!isOpen || closeNotified) return false
        val currentEngine = engine ?: return false
        val currentSignaling = signaling ?: return false
        return iceRestartMutex.withLock {
            if (!isOpen || closeNotified || engine !== currentEngine) return@withLock false
            try {
                if (!currentSignaling.reconnectNow()) return@withLock false
                val restarted = withContext(Dispatchers.IO) {
                    runCatching { currentEngine.restartIce(timeoutMs) }.getOrDefault(false)
                }
                if (restarted && !closeNotified) {
                    recordInboundActivity()
                    updateCarrier(runCatching { currentEngine.carrier() }.getOrDefault(""))
                }
                restarted
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                false
            }
        }
    }

    override fun close() {
        val currentEngine: QuicNativeEngine?
        val currentSignaling: P2PSignalingClient?
        synchronized(stateLock) {
            closeNotified = true
            isOpen = false
            currentEngine = engine
            engine = null
            currentSignaling = signaling
            signaling = null
        }
        synchronized(outboundSignalLock) {
            signalingReady = false
            pendingOutboundSignals.clear()
        }
        unexpectedCloseListener = null
        carrierSuspectListener = null
        carrierHandoffListener = null
        connectedDeferred.completeExceptionally(IllegalStateException("P2P transport closed"))
        activeCalls.toList().forEach { call ->
            activeCalls.remove(call)
            runCatching { call.cancel() }
        }
        mutableResolvedCarrier.value = P2PIceCarrier.Unknown
        runCatching { currentEngine?.close() }
        runCatching { currentSignaling?.close() }
        scope.cancel()
    }

    internal fun buildConfigJson(): String {
        val obj = buildJsonObject {
            put("iceServers", buildJsonArray {
                for (server in candidate.iceServers) {
                    add(buildJsonObject {
                        put("urls", buildJsonArray { add(server.url) })
                        server.username?.takeIf { it.isNotEmpty() }?.let { put("username", it) }
                        server.password?.takeIf { it.isNotEmpty() }?.let { put("credential", it) }
                    })
                }
            })
            put("relayOnly", candidate.turnOnly)
            handoffOfferId?.let { put("handoffId", it) }
            put("connectTimeoutMs", connectTimeoutMs.coerceAtLeast(1L))
        }
        return Json.encodeToString(JsonObject.serializer(), obj)
    }

    private suspend fun executeBridgeCall(
        request: P2PHttpRequest,
        body: RequestBody?,
        timeoutMs: Long,
    ): Result<P2PHttpResponse> {
        if (closeNotified || !isOpen) {
            return Result.failure(IllegalStateException("P2P transport closed"))
        }
        val currentEngine = engine ?: return Result.failure(IllegalStateException("P2P transport closed"))
        val baseUrl = currentEngine.bridgeBaseUrl().trimEnd('/')
        val token = currentEngine.bridgeToken()
        if (!baseUrl.startsWith("http://127.0.0.1:") || token.isBlank()) {
            return Result.failure(IllegalStateException("QUIC loopback bridge is unavailable"))
        }
        val path = if (request.path.startsWith("/")) request.path else "/${request.path}"
        val builder = Request.Builder().url(baseUrl + path)
        for ((name, value) in request.headers) {
            if (name.equals("Host", ignoreCase = true) || name.equals(BRIDGE_TOKEN_HEADER, ignoreCase = true)) {
                continue
            }
            builder.header(name, value)
        }
        builder.header(BRIDGE_TOKEN_HEADER, token)
        val method = request.method.uppercase().ifBlank { "GET" }
        when (method) {
            "GET", "HEAD" -> builder.method(method, null)
            "POST", "PUT", "PATCH" -> builder.method(method, body ?: EMPTY_BODY)
            else -> builder.method(method, body)
        }
        val httpRequest = builder.build()
        val client = clientForTimeout(timeoutMs)

        return try {
            var activeCall: Call? = null
            val outcome = withTimeoutOrNull(timeoutMs) {
                suspendCancellableCoroutine<Result<P2PHttpResponse>> { cont ->
                    val call = client.newCall(httpRequest)
                    activeCall = call
                    activeCalls.add(call)
                    if (closeNotified || !isOpen) {
                        activeCalls.remove(call)
                        call.cancel()
                        if (cont.isActive) {
                            cont.resume(Result.failure(IllegalStateException("P2P transport closed")))
                        }
                        return@suspendCancellableCoroutine
                    }
                    cont.invokeOnCancellation {
                        activeCalls.remove(call)
                        call.cancel()
                    }
                    call.enqueue(object : Callback {
                        override fun onFailure(call: Call, e: IOException) {
                            activeCalls.remove(call)
                            if (!cont.isActive) return
                            val mapped: Exception = when {
                                closeNotified || !isOpen -> IllegalStateException("P2P transport closed")
                                isTimeoutException(e) -> P2PRequestTimeoutException()
                                else -> e
                            }
                            cont.resume(Result.failure(mapped))
                        }

                        override fun onResponse(call: Call, response: Response) {
                            activeCalls.remove(call)
                            try {
                                response.use { resp ->
                                    if (closeNotified || !isOpen) {
                                        if (cont.isActive) {
                                            cont.resume(Result.failure(IllegalStateException("P2P transport closed")))
                                        }
                                        return
                                    }
                                    val respBytes = resp.body?.bytes() ?: ByteArray(0)
                                    val respHeaders = resp.headers.toMap()
                                    recordInboundActivity()
                                    if (resp.code in 200..299) {
                                        successfulResponses.incrementAndGet()
                                    }
                                    if (cont.isActive) {
                                        cont.resume(
                                            Result.success(
                                                P2PHttpResponse(
                                                    id = request.id,
                                                    status = resp.code,
                                                    headers = respHeaders,
                                                    rawBodyBytes = respBytes,
                                                ),
                                            ),
                                        )
                                    }
                                }
                            } catch (cancelled: CancellationException) {
                                throw cancelled
                            } catch (e: Exception) {
                                if (!cont.isActive) return
                                val mapped: Exception = when {
                                    closeNotified || !isOpen -> IllegalStateException("P2P transport closed")
                                    isTimeoutException(e) -> P2PRequestTimeoutException()
                                    else -> e
                                }
                                cont.resume(Result.failure(mapped))
                            }
                        }
                    })
                }
            }
            if (outcome == null) {
                activeCall?.let {
                    activeCalls.remove(it)
                    it.cancel()
                }
                Result.failure(P2PRequestTimeoutException())
            } else {
                outcome
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Result.failure(error)
        }
    }

    private fun clientForTimeout(timeoutMs: Long): OkHttpClient {
        val defaultMs = requestTimeoutMs.coerceAtLeast(1L)
        return if (timeoutMs == defaultMs) {
            bridgeBaseClient
        } else {
            bridgeBaseClient.newBuilder()
                .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .writeTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .callTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .build()
        }
    }

    private fun failConnection(reason: String) {
        if (connectFailure == null) connectFailure = reason
        connectedDeferred.completeExceptionally(IllegalStateException(reason))
        notifyUnexpectedClose(reason)
    }

    private fun notifyUnexpectedClose(reason: String) {
        val listener: ((String) -> Unit)?
        synchronized(stateLock) {
            if (closeNotified) return
            closeNotified = true
            isOpen = false
            listener = unexpectedCloseListener
        }
        listener?.invoke(reason)
        close()
    }

    private fun updateCarrier(carrier: String) {
        val mapped = when (carrier.trim().lowercase()) {
            "p2p" -> P2PIceCarrier.P2P
            "turn" -> P2PIceCarrier.Turn
            else -> P2PIceCarrier.Unknown
        }
        if (mapped != P2PIceCarrier.Unknown || mutableResolvedCarrier.value == P2PIceCarrier.Unknown) {
            mutableResolvedCarrier.value = mapped
        }
    }

    private fun recordInboundActivity() {
        lastInboundFrameNanos.set(nanoClock())
        inboundFrames.incrementAndGet()
    }

    private fun headerIgnoreCase(headers: Map<String, String>, name: String): String? =
        headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value

    private fun isTimeoutException(error: Throwable): Boolean =
        error is SocketTimeoutException ||
            (error is InterruptedIOException && error.message?.contains("timeout", ignoreCase = true) == true)
}
