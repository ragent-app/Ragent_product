package com.andysagent.ragent.core.p2p

import mobile.Mobile
import mobile.Session
import mobile.SessionListener
import java.util.concurrent.atomic.AtomicBoolean

/** Receives asynchronous lifecycle, signaling, and push invalidation events from [QuicNativeEngine]. */
interface QuicEngineListener {
    fun onOutboundSignal(jsonMsg: String)
    fun onConnected(carrier: String)
    fun onCarrierChanged(carrier: String)
    fun onSuspect()
    fun onClosed(reason: String)
    fun onInvalidation(jsonPayload: String)
}

/** Abstraction over the Go `mobile.Session` AAR so JVM unit tests can inject fake engines without native `.so` loading. */
interface QuicNativeEngine {
    fun start()
    fun handleSignal(signalJson: String)
    fun bridgeBaseUrl(): String
    fun bridgePort(): Long
    fun bridgeToken(): String
    fun carrier(): String
    fun probeLiveness(timeoutMs: Long): Boolean
    fun restartIce(timeoutMs: Long): Boolean
    fun close()
}

fun interface QuicEngineFactory {
    fun create(configJson: String, listener: QuicEngineListener): QuicNativeEngine
}

/** Production [QuicNativeEngine] backed by `ragent-quic-p2p.aar` (`mobile.Mobile` / `mobile.Session`). */
class GomobileQuicEngine private constructor(
    private val session: Session,
) : QuicNativeEngine {

    override fun start() {
        session.start()
    }

    override fun handleSignal(signalJson: String) {
        session.handleSignal(signalJson)
    }

    override fun bridgeBaseUrl(): String = session.bridgeBaseURL()

    override fun bridgePort(): Long = session.bridgePort()

    override fun bridgeToken(): String = session.bridgeToken()

    override fun carrier(): String = session.carrier()

    override fun probeLiveness(timeoutMs: Long): Boolean = session.probeLiveness(timeoutMs)

    override fun restartIce(timeoutMs: Long): Boolean = session.restartICE(timeoutMs)

    override fun close() {
        runCatching { session.close() }
    }

    companion object {
        private val warmedUp = AtomicBoolean(false)

        fun touch() {
            Mobile.touch()
        }

        /** Idempotently pre-load `libgojni.so` and initialize the Go runtime off the main thread. */
        fun warmUp() {
            if (!warmedUp.compareAndSet(false, true)) return
            runCatching { touch() }.onFailure { warmedUp.set(false) }
        }

        val Factory: QuicEngineFactory = QuicEngineFactory { configJson, listener ->
            Mobile.touch()
            val bridgeListener = object : SessionListener {
                override fun onOutboundSignal(jsonMsg: String?) {
                    if (!jsonMsg.isNullOrBlank()) listener.onOutboundSignal(jsonMsg)
                }

                override fun onConnected(carrier: String?) {
                    listener.onConnected(carrier.orEmpty())
                }

                override fun onCarrierChanged(carrier: String?) {
                    listener.onCarrierChanged(carrier.orEmpty())
                }

                override fun onSuspect() {
                    listener.onSuspect()
                }

                override fun onClosed(reason: String?) {
                    listener.onClosed(reason.orEmpty())
                }

                override fun onInvalidation(jsonPayload: String?) {
                    if (!jsonPayload.isNullOrBlank()) listener.onInvalidation(jsonPayload)
                }
            }
            val session = Mobile.newSession(configJson, bridgeListener)
            GomobileQuicEngine(session)
        }
    }
}
