package com.andysagent.ragent.core.p2p

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.withTimeoutOrNull
import java.io.InputStream
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/** The individual request expired; this alone does not prove the carrier is dead. */
class P2PRequestTimeoutException : IllegalStateException("P2P request timed out")

/** Live ICE path resolved for a [P2PSession] (`P2P` for host/srflx/prflx, `Turn` when relayed). */
enum class P2PIceCarrier {
    Unknown,
    P2P,
    Turn,
}

private val DefaultUnresolvedCarrierFlow: StateFlow<P2PIceCarrier> =
    MutableStateFlow(P2PIceCarrier.Unknown).asStateFlow()

/** A P2P transport session that can tunnel HTTP requests and push events to the peer host. */
interface P2PSession {
    val isOpen: Boolean

    /** Monotonic count of successful responses received on this session. */
    val successfulResponseGeneration: Long get() = 0L

    /** Milliseconds elapsed since the last inbound frame/response, or [Long.MAX_VALUE] if none. */
    val lastInboundFrameElapsedMs: Long get() = Long.MAX_VALUE

    /** Monotonic count of inbound frames/responses observed on this session. */
    val inboundFrameGeneration: Long get() = 0L

    /** True when lightweight keepalive ping/pong probes are supported over the carrier. */
    val supportsKeepaliveProbe: Boolean get() = false

    /** Serialized JSON invalidation payloads pushed by the peer. */
    val invalidations: Flow<String> get() = emptyFlow()

    /** True when server-initiated push invalidations are supported on this carrier. */
    val supportsPushInvalidations: Boolean get() = false

    /** Live ICE transport path selected by ICE (`P2P` for host/srflx/prflx, `Turn` when relayed). */
    val resolvedCarrier: StateFlow<P2PIceCarrier> get() = DefaultUnresolvedCarrierFlow

    /**
     * Receives unexpected transport loss. Explicit [close] calls do not invoke
     * this listener; the connectivity owner decides when to reconnect.
     */
    fun setUnexpectedCloseListener(listener: ((String) -> Unit)?) {}

    /** Receives a non-destructive suspect signal (e.g. ICE entered DISCONNECTED while open). */
    fun setCarrierSuspectListener(listener: (() -> Unit)?) {}

    /** True when the session can attempt an in-place ICE restart without tearing down the tunnel. */
    val supportsIceRestart: Boolean get() = false

    /** Attempts an in-place ICE restart over signaling, returning true if the carrier recovers cleanly. */
    suspend fun restartIce(timeoutMs: Long = 2_500L): Boolean = false

    /**
     * Probe carrier liveness within [timeoutMs].
     * Uses native keepalive ping/pong when [supportsKeepaliveProbe] is true; otherwise falls back to `GET /api/auth/me`.
     */
    suspend fun probeLiveness(timeoutMs: Long): Boolean = withTimeoutOrNull(timeoutMs) {
        request(
            P2PHttpRequest(
                id = UUID.randomUUID().toString(),
                method = "GET",
                path = "/api/auth/me",
            ),
        ).getOrNull()?.let { it.error == null && it.status > 0 } == true
    } ?: false

    /** A verified peer requests a new carrier while this session stays usable. */
    fun setCarrierHandoffListener(listener: ((Long, String) -> Unit)?) {}

    /** Bind a replacement offer to the standby that requested the handoff. */
    fun configureHandoffOffer(handoffId: String): Boolean = false

    /** Release/reacquire signaling without intentionally closing the carrier. */
    fun suspendSignalingForHandoff(): Boolean = false
    suspend fun resumeSignalingAfterHandoff(): Boolean = false

    /**
     * Establish the signaling + P2P connection.
     * Returns [Result.success] once the tunnel is ready,
     * or [Result.failure] on timeout / error.
     */
    suspend fun connect(): Result<Unit>

    /**
     * Send an HTTP request and wait for the corresponding response.
     * Responses are correlated by [P2PHttpRequest.id].
     */
    suspend fun request(request: P2PHttpRequest): Result<P2PHttpResponse>

    /** Send an HTTP request with an explicit timeout override in milliseconds. */
    suspend fun request(request: P2PHttpRequest, timeoutMs: Long?): Result<P2PHttpResponse> =
        if (timeoutMs == null || timeoutMs <= 0L) request(request)
        else withTimeoutOrNull(timeoutMs) { request(request) } ?: Result.failure(P2PRequestTimeoutException())

    /** Streams a bounded binary HTTP body without materializing or Base64-encoding the full body. */
    suspend fun requestStream(
        request: P2PHttpRequest,
        totalBytes: Long,
        sha256: String,
        openBody: () -> InputStream,
        onProgress: (sentBytes: Long, totalBytes: Long) -> Unit = { _, _ -> },
    ): Result<P2PHttpResponse> =
        Result.failure(UnsupportedOperationException("P2P streaming request bodies are unsupported"))

    /** Release all resources (QUIC/ICE engine, bridge, signaling socket). */
    fun close()
}

/** Injectable factory so ConnectivitySupervisor can remain testable. */
fun interface P2PSessionFactory {
    suspend fun create(candidate: P2PCandidate): P2PSession
}

/** Tracks an in-flight request so completion and cancellation race safely at most once. */
internal class PendingRequest(
    onResponse: (P2PHttpResponse) -> Unit,
    onError: (Exception) -> Unit,
) {
    private val response = onResponse
    private val error = onError
    private val completed = AtomicBoolean(false)
    fun onResponse(value: P2PHttpResponse) { if (completed.compareAndSet(false, true)) response(value) }
    fun onError(value: Exception) { if (completed.compareAndSet(false, true)) error(value) }
    fun cancel() { completed.compareAndSet(false, true) }
}
