package com.andysagent.ragent.core.p2p

import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import okhttp3.OkHttpClient
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class QuicIceTransportTest {

    private val json = Json { ignoreUnknownKeys = false }

    private class FakeEngine(
        private val bridgeServer: MockWebServer,
        private val listener: QuicEngineListener,
        private val initialCarrier: String = "turn",
        private val bridgeTokenValue: String = "bridge_secret_token_hex_0123456789abcdef",
    ) : QuicNativeEngine {
        var started = false
        var closed = false
        val handledSignals = CopyOnWriteArrayList<String>()
        var currentCarrier = initialCarrier
        var livenessHandler: (Long) -> Boolean = { true }
        var restartHandler: (Long) -> Boolean = { true }
        var onStartHook: ((FakeEngine, QuicEngineListener) -> Unit)? = null

        override fun start() {
            started = true
            onStartHook?.invoke(this, listener)
        }

        override fun handleSignal(signalJson: String) {
            handledSignals.add(signalJson)
        }

        override fun bridgeBaseUrl(): String = bridgeServer.url("/").toString().trimEnd('/')
        override fun bridgePort(): Long = bridgeServer.port.toLong()
        override fun bridgeToken(): String = bridgeTokenValue
        override fun carrier(): String = currentCarrier
        override fun probeLiveness(timeoutMs: Long): Boolean = livenessHandler(timeoutMs)
        override fun restartIce(timeoutMs: Long): Boolean = restartHandler(timeoutMs)
        override fun close() {
            closed = true
        }
    }

    private class SignalingFixture(
        private val roomId: String,
        private val secret: String,
    ) {
        val server = MockWebServer()
        val clientSignals = LinkedBlockingQueue<JSONObject>()
        val sockets = LinkedBlockingQueue<WebSocket>()
        private var outboundSeq = 0

        fun enqueueSessionUpgrade(
            onJoinReceived: (() -> Unit)? = null,
            joinGate: CountDownLatch? = null,
        ) {
            server.enqueue(MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                override fun onMessage(webSocket: WebSocket, text: String) {
                    val msg = JSONObject(text)
                    when (msg.optString("type")) {
                        "join" -> {
                            onJoinReceived?.invoke()
                            if (joinGate != null) {
                                assertTrue(joinGate.await(5, TimeUnit.SECONDS), "Timed out waiting for test joinGate")
                            }
                            webSocket.send(
                                JSONObject()
                                    .put("type", "joined")
                                    .put("roomId", roomId)
                                    .put("role", "mobile")
                                    .toString(),
                            )
                            sockets.offer(webSocket)
                        }
                        "signal" -> {
                            val env = msg.getJSONObject("envelope")
                            val parsed = Json.parseToJsonElement(text).jsonObject
                            val parsedEnv = parsed.getValue("envelope").jsonObject
                            val rawPayload = Json.encodeToString(
                                kotlinx.serialization.json.JsonObject.serializer(),
                                parsedEnv.getValue("payload").jsonObject,
                            )
                            assertTrue(
                                P2PProtocol.verify(
                                    roomId = env.getString("roomId"),
                                    secret = secret,
                                    seq = env.getInt("seq"),
                                    timestamp = env.getLong("timestamp"),
                                    payloadJson = rawPayload,
                                    mac = env.getString("mac"),
                                ),
                                "Outbound signal HMAC verification failed for $rawPayload",
                            )
                            clientSignals.offer(env.getJSONObject("payload"))
                        }
                    }
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(code, reason)
                }
            }))
        }

        fun sendServerSignal(socket: WebSocket, payload: JSONObject) {
            val seq = ++outboundSeq
            val timestamp = System.currentTimeMillis()
            val payloadStr = payload.toString()
            val mac = P2PProtocol.sign(roomId, secret, seq, payloadStr, timestamp)
            val envelope = JSONObject()
                .put("v", 1)
                .put("roomId", roomId)
                .put("seq", seq)
                .put("timestamp", timestamp)
                .put("payload", payload)
                .put("mac", mac)
            socket.send(
                JSONObject()
                    .put("type", "signal")
                    .put("roomId", roomId)
                    .put("envelope", envelope)
                    .toString(),
            )
        }

        fun start() = server.start()
        fun url() = server.url("/").toString()
        fun shutdown() = server.shutdown()
    }

    private fun candidate(
        signalingUrl: String,
        roomId: String,
        secret: String,
        turnOnly: Boolean = false,
    ) = P2PCandidate(
        signalingUrl = signalingUrl,
        roomId = roomId,
        secret = secret,
        iceServers = listOf(
            IceServer("turns:turn.example.test:443?transport=tcp", "u1", "p1"),
        ),
        turnOnly = turnOnly,
    )

    @Test
    fun `connect exchanges quic signals, verifies configJson, and serves HTTP with rawBodyBytes`() = runBlocking {
        val roomId = P2PProtocol.createP2PRoomId("test-secret")
        val secret = "test-secret"
        val signaling = SignalingFixture(roomId, secret)
        signaling.enqueueSessionUpgrade()
        signaling.start()

        val bridge = MockWebServer()
        bridge.enqueue(
            MockResponse()
                .setResponseCode(200)
                .addHeader("Content-Type", "application/json")
                .addHeader("X-Test-Reply", "ok")
                .setBody("""{"ok":true}"""),
        )
        bridge.enqueue(
            MockResponse()
                .setResponseCode(201)
                .addHeader("Content-Type", "application/octet-stream")
                .setBody(okio.Buffer().write(byteArrayOf(1, 2, 3, 4))),
        )
        bridge.start()

        var capturedConfig: String? = null
        lateinit var createdEngine: FakeEngine
        lateinit var capturedListener: QuicEngineListener

        val transport = QuicIceTransport(
            candidate = candidate(signaling.url(), roomId, secret, turnOnly = true),
            sharedHttpClient = OkHttpClient(),
            engineFactory = QuicEngineFactory { configJson, listener ->
                capturedConfig = configJson
                capturedListener = listener
                FakeEngine(bridge, listener, initialCarrier = "turn").also { eng ->
                    createdEngine = eng
                    eng.onStartHook = { _, l ->
                        l.onOutboundSignal("""{"type":"quic_offer","ufrag":"mobU","pwd":"mobP","certSha256":"${"b".repeat(64)}","alpn":"ragent-quic-v1"}""")
                        l.onOutboundSignal("""{"type":"quic_candidate","candidate":"candidate:1 1 udp 100 10.0.0.2 50000 typ host"}""")
                    }
                }
            },
            connectTimeoutMs = 5_000L,
            requestTimeoutMs = 5_000L,
        )

        try {
            val connectJob = async(kotlinx.coroutines.Dispatchers.IO) { transport.connect() }

            val socket = assertNotNull(signaling.sockets.poll(3, TimeUnit.SECONDS))
            val offer = assertNotNull(signaling.clientSignals.poll(3, TimeUnit.SECONDS))
            assertEquals("quic_offer", offer.getString("type"))
            val cand = assertNotNull(signaling.clientSignals.poll(3, TimeUnit.SECONDS))
            assertEquals("quic_candidate", cand.getString("type"))

            // Deliver quic_answer & quic_candidate from host over signaling
            signaling.sendServerSignal(
                socket,
                JSONObject()
                    .put("type", "quic_answer")
                    .put("ufrag", "hostU")
                    .put("pwd", "hostP")
                    .put("certSha256", "c".repeat(64))
                    .put("alpn", "ragent-quic-v1"),
            )
            signaling.sendServerSignal(
                socket,
                JSONObject()
                    .put("type", "quic_candidate")
                    .put("candidate", "candidate:2 1 udp 100 10.0.0.3 50001 typ relay"),
            )

            // Wait until engine receives signals, then mark connected
            val deadline = System.currentTimeMillis() + 3_000L
            while (createdEngine.handledSignals.size < 2 && System.currentTimeMillis() < deadline) {
                kotlinx.coroutines.delay(10)
            }
            assertEquals(2, createdEngine.handledSignals.size)
            assertTrue(createdEngine.handledSignals.any { it.contains("quic_answer") })
            assertTrue(createdEngine.handledSignals.any { it.contains("quic_candidate") })

            capturedListener.onConnected("turn")
            val connectResult = connectJob.await()
            assertTrue(connectResult.isSuccess)
            assertTrue(transport.isOpen)
            assertEquals(P2PIceCarrier.Turn, transport.resolvedCarrier.value)

            // Verify configJson structure
            val cfg = json.parseToJsonElement(assertNotNull(capturedConfig)).jsonObject
            assertTrue(cfg.getValue("relayOnly").jsonPrimitive.boolean)
            assertEquals(5_000L, cfg.getValue("connectTimeoutMs").jsonPrimitive.long)
            val ice0 = cfg.getValue("iceServers").jsonArray[0].jsonObject
            assertEquals("turns:turn.example.test:443?transport=tcp", ice0.getValue("urls").jsonArray[0].jsonPrimitive.content)
            assertEquals("u1", ice0.getValue("username").jsonPrimitive.content)
            assertEquals("p1", ice0.getValue("credential").jsonPrimitive.content)

            // GET request over bridge
            val getResp = transport.request(
                P2PHttpRequest(
                    id = "req-get-1",
                    method = "GET",
                    path = "/api/projects?q=1",
                    headers = mapOf(
                        "Authorization" to "Bearer tok",
                        "X-Ragent-Bridge-Token" to "spoofed",
                    ),
                ),
            ).getOrThrow()
            assertEquals(200, getResp.status)
            assertEquals("", getResp.bodyBase64, "QUIC bridge response must not Base64-encode body")
            assertEquals("""{"ok":true}""", String(getResp.decodedBodyBytes(), Charsets.UTF_8))
            assertEquals("ok", getResp.headers["X-Test-Reply"])
            assertEquals(1L, transport.successfulResponseGeneration)
            assertEquals(1L, transport.inboundFrameGeneration)

            val recordedGet = bridge.takeRequest()
            assertEquals("GET", recordedGet.method)
            assertEquals("/api/projects?q=1", recordedGet.path)
            assertEquals("Bearer tok", recordedGet.getHeader("Authorization"))
            assertEquals(createdEngine.bridgeToken(), recordedGet.getHeader("X-Ragent-Bridge-Token"))

            // POST request with binary rawBodyBytes
            val postResp = transport.request(
                P2PHttpRequest(
                    id = "req-post-1",
                    method = "POST",
                    path = "/api/echo",
                    headers = mapOf("Content-Type" to "text/plain"),
                    bodyBase64 = P2PProtocol.encodeBody("hello-quic"),
                ),
            ).getOrThrow()
            assertEquals(201, postResp.status)
            assertContentEquals(byteArrayOf(1, 2, 3, 4), postResp.decodedBodyBytes())
            assertEquals(2L, transport.successfulResponseGeneration)
            assertEquals(2L, transport.inboundFrameGeneration)

            val recordedPost = bridge.takeRequest()
            assertEquals("POST", recordedPost.method)
            assertEquals("hello-quic", recordedPost.body.readUtf8())
            assertEquals(createdEngine.bridgeToken(), recordedPost.getHeader("X-Ragent-Bridge-Token"))
        } finally {
            transport.close()
            bridge.shutdown()
            signaling.shutdown()
        }
    }

    @Test
    fun `requestStream streams raw bytes, checks sha256, and reports progress`() = runBlocking {
        val roomId = P2PProtocol.createP2PRoomId("stream-secret")
        val signaling = SignalingFixture(roomId, "stream-secret")
        signaling.enqueueSessionUpgrade()
        signaling.start()

        val bridge = MockWebServer()
        bridge.enqueue(MockResponse().setResponseCode(200).setBody("""{"uploaded":true}"""))
        bridge.start()

        val payload = ByteArray(100_000) { (it % 251).toByte() }
        val sha256 = MessageDigest.getInstance("SHA-256").digest(payload).joinToString("") { "%02x".format(it) }

        val transport = QuicIceTransport(
            candidate = candidate(signaling.url(), roomId, "stream-secret"),
            sharedHttpClient = OkHttpClient(),
            engineFactory = QuicEngineFactory { _, listener ->
                FakeEngine(bridge, listener).also { eng ->
                    eng.onStartHook = { _, l -> l.onConnected("p2p") }
                }
            },
        )

        try {
            assertTrue(transport.connect().isSuccess)
            val progressCalls = mutableListOf<Pair<Long, Long>>()
            val uploadReq = P2PHttpRequest(
                id = "stream-1",
                method = "PATCH",
                path = "/api/assets/fasset_${"a".repeat(24)}/upload",
                headers = mapOf(
                    "Content-Type" to "application/octet-stream",
                    "X-Ragent-Upload-Sha256" to sha256,
                ),
            )
            val resp = transport.requestStream(
                request = uploadReq,
                totalBytes = payload.size.toLong(),
                sha256 = sha256,
                openBody = { ByteArrayInputStream(payload) },
                onProgress = { sent, total -> progressCalls += sent to total },
            ).getOrThrow()

            assertEquals(200, resp.status)
            assertEquals("""{"uploaded":true}""", String(resp.decodedBodyBytes(), Charsets.UTF_8))
            assertTrue(progressCalls.isNotEmpty())
            assertEquals(payload.size.toLong() to payload.size.toLong(), progressCalls.last())

            val recorded = bridge.takeRequest()
            assertEquals("PATCH", recorded.method)
            assertContentEquals(payload, recorded.body.readByteArray())

            // Digest mismatch must fail
            val bad = transport.requestStream(
                request = uploadReq.copy(id = "stream-bad"),
                totalBytes = payload.size.toLong(),
                sha256 = "0".repeat(64),
                openBody = { ByteArrayInputStream(payload) },
            )
            assertTrue(bad.isFailure)
        } finally {
            transport.close()
            bridge.shutdown()
            signaling.shutdown()
        }
    }

    @Test
    fun `liveness probe, restartIce, invalidations, carrier updates, handoff, suspect, and close behave cleanly`() = runBlocking {
        val roomId = P2PProtocol.createP2PRoomId("lifecycle-secret")
        val signaling = SignalingFixture(roomId, "lifecycle-secret")
        signaling.enqueueSessionUpgrade()
        signaling.enqueueSessionUpgrade() // for restartIce reconnectNow()
        signaling.enqueueSessionUpgrade() // for resumeSignalingAfterHandoff()
        signaling.start()

        val bridge = MockWebServer()
        bridge.start()

        var nowNanos = 1_000_000_000L
        lateinit var listener: QuicEngineListener
        lateinit var engine: FakeEngine
        var lastConfig: String? = null

        val transport = QuicIceTransport(
            candidate = candidate(signaling.url(), roomId, "lifecycle-secret"),
            sharedHttpClient = OkHttpClient(),
            engineFactory = QuicEngineFactory { cfg, l ->
                lastConfig = cfg
                listener = l
                FakeEngine(bridge, l, initialCarrier = "turn").also { eng ->
                    engine = eng
                    eng.onStartHook = { _, cb -> cb.onConnected("turn") }
                }
            },
        )
        transport.nanoClock = { nowNanos }

        try {
            assertFalse(transport.configureHandoffOffer("not-a-handoff-id"))
            val handoffId = "a".repeat(32)
            assertTrue(transport.configureHandoffOffer(handoffId))
            assertTrue(transport.connect().isSuccess)
            assertFalse(transport.configureHandoffOffer("b".repeat(32)), "Cannot configure handoff after open")
            assertTrue(lastConfig!!.contains(""""handoffId":"$handoffId""""))
            assertEquals(P2PIceCarrier.Turn, transport.resolvedCarrier.value)

            // Carrier update
            listener.onCarrierChanged("p2p")
            assertEquals(P2PIceCarrier.P2P, transport.resolvedCarrier.value)

            // Liveness probe updates inbound timestamps
            nowNanos = 5_000_000_000L
            engine.livenessHandler = { true }
            assertTrue(transport.probeLiveness(1_000L))
            assertEquals(1L, transport.inboundFrameGeneration)
            nowNanos = 5_250_000_000L
            assertEquals(250L, transport.lastInboundFrameElapsedMs)

            engine.livenessHandler = { false }
            assertFalse(transport.probeLiveness(1_000L))
            assertEquals(1L, transport.inboundFrameGeneration)

            // Push invalidation flow
            val invPayload = """{"type":"sessions_invalidated"}"""
            val invalidationDeferred = async(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) {
                transport.invalidations.first()
            }
            listener.onInvalidation(invPayload)
            assertEquals(invPayload, kotlinx.coroutines.withTimeout(3_000L) { invalidationDeferred.await() })
            assertEquals(2L, transport.inboundFrameGeneration)

            // Handoff request over signaling + suspend/resume signaling
            var handoffEvent: Pair<Long, String>? = null
            transport.setCarrierHandoffListener { timeout, id -> handoffEvent = timeout to id }
            val socket1 = assertNotNull(signaling.sockets.poll(3, TimeUnit.SECONDS))
            signaling.sendServerSignal(
                socket1,
                JSONObject()
                    .put("type", "carrier_handoff_requested")
                    .put("version", 1)
                    .put("timeoutMs", 15_000)
                    .put("handoffId", "c".repeat(32)),
            )
            val handoffDeadline = System.currentTimeMillis() + 3_000L
            while (handoffEvent == null && System.currentTimeMillis() < handoffDeadline) {
                kotlinx.coroutines.delay(10)
            }
            assertEquals(15_000L to "c".repeat(32), handoffEvent)

            // ICE restart reconnects signaling and delegates to engine
            engine.currentCarrier = "p2p"
            engine.restartHandler = {
                listener.onOutboundSignal("""{"type":"quic_restart_offer","ufrag":"rU","pwd":"rP"}""")
                true
            }
            nowNanos = 9_000_000_000L
            assertTrue(transport.restartIce(2_500L))
            val restartOffer = assertNotNull(signaling.clientSignals.poll(3, TimeUnit.SECONDS))
            assertEquals("quic_restart_offer", restartOffer.getString("type"))
            assertEquals(3L, transport.inboundFrameGeneration)

            // Suspend and resume signaling for handoff keeps transport open
            assertTrue(transport.suspendSignalingForHandoff())
            assertTrue(transport.isOpen)
            assertTrue(transport.resumeSignalingAfterHandoff())
            assertTrue(transport.isOpen)

            // onSuspect notifies without closing
            var suspects = 0
            transport.setCarrierSuspectListener { suspects++ }
            listener.onSuspect()
            assertEquals(1, suspects)
            assertTrue(transport.isOpen)

            // Unexpected close from native engine propagates once
            val closeReasons = mutableListOf<String>()
            transport.setUnexpectedCloseListener { closeReasons += it }
            listener.onClosed("ice_failed")
            listener.onClosed("duplicate")
            assertEquals(listOf("ice_failed"), closeReasons)
            assertFalse(transport.isOpen)
            assertTrue(engine.closed)
        } finally {
            transport.close()
            bridge.shutdown()
            signaling.shutdown()
        }
    }

    @Test
    fun `explicit close never invokes unexpectedCloseListener`() = runBlocking {
        val roomId = P2PProtocol.createP2PRoomId("explicit-close")
        val signaling = SignalingFixture(roomId, "explicit-close")
        signaling.enqueueSessionUpgrade()
        signaling.start()

        val bridge = MockWebServer()
        bridge.start()

        lateinit var listener: QuicEngineListener
        val transport = QuicIceTransport(
            candidate = candidate(signaling.url(), roomId, "explicit-close"),
            sharedHttpClient = OkHttpClient(),
            engineFactory = QuicEngineFactory { _, l ->
                listener = l
                FakeEngine(bridge, l).also { eng ->
                    eng.onStartHook = { _, cb -> cb.onConnected("p2p") }
                }
            },
        )

        try {
            assertTrue(transport.connect().isSuccess)
            var unexpectedCloses = 0
            transport.setUnexpectedCloseListener { unexpectedCloses++ }
            transport.close()
            listener.onClosed("closed")
            assertEquals(0, unexpectedCloses)
            assertFalse(transport.isOpen)
        } finally {
            transport.close()
            bridge.shutdown()
            signaling.shutdown()
        }
    }

    @Test
    fun `early outbound signals emitted before signaling join are buffered and flushed in strict FIFO order`() = runBlocking {
        val roomId = P2PProtocol.createP2PRoomId("parallel-buffer-secret")
        val secret = "parallel-buffer-secret"
        val joinReceivedByServer = CountDownLatch(1)
        val engineEmittedBeforeJoin = CountDownLatch(1)
        val releaseJoinAck = CountDownLatch(1)

        val signaling = SignalingFixture(roomId, secret)
        signaling.enqueueSessionUpgrade(
            onJoinReceived = { joinReceivedByServer.countDown() },
            joinGate = releaseJoinAck,
        )
        signaling.start()

        val bridge = MockWebServer()
        bridge.enqueue(
            MockResponse()
                .setResponseCode(200)
                .addHeader("Content-Type", "application/json")
                .setBody("""{"bridge":"ok"}"""),
        )
        bridge.start()

        lateinit var createdEngine: FakeEngine
        lateinit var capturedListener: QuicEngineListener

        val cand1 = "candidate:1 1 udp 100 10.0.0.2 50001 typ host"
        val cand2 = "candidate:2 1 udp 100 10.0.0.3 50002 typ srflx"

        val transport = QuicIceTransport(
            candidate = candidate(signaling.url(), roomId, secret),
            sharedHttpClient = OkHttpClient(),
            engineFactory = QuicEngineFactory { _, listener ->
                capturedListener = listener
                FakeEngine(bridge, listener, initialCarrier = "p2p").also { eng ->
                    createdEngine = eng
                    eng.onStartHook = { _, l ->
                        l.onOutboundSignal("""{"type":"quic_offer","ufrag":"mobU","pwd":"mobP","certSha256":"${"d".repeat(64)}","alpn":"ragent-quic-v1"}""")
                        l.onOutboundSignal("""{"type":"quic_candidate","candidate":"$cand1"}""")
                        l.onOutboundSignal("""{"type":"quic_candidate","candidate":"$cand2"}""")
                        engineEmittedBeforeJoin.countDown()
                    }
                }
            },
            connectTimeoutMs = 5_000L,
            requestTimeoutMs = 5_000L,
        )

        try {
            val connectJob = async(kotlinx.coroutines.Dispatchers.IO) { transport.connect() }

            // Wait until both signaling join is pending at the server AND the engine has
            // already emitted quic_offer + 2 quic_candidates off its parallel start().
            assertTrue(joinReceivedByServer.await(3, TimeUnit.SECONDS), "Signaling server must receive join")
            assertTrue(engineEmittedBeforeJoin.await(3, TimeUnit.SECONDS), "Engine must emit signals before join ack")
            assertTrue(signaling.clientSignals.isEmpty(), "Buffered signals must not be sent before joined ack")
            assertFalse(connectJob.isCompleted, "connect() must not fail or finish before joined ack")

            // Unblock the server's joined ack; buffered signals should flush in exact FIFO order.
            releaseJoinAck.countDown()

            val socket = assertNotNull(signaling.sockets.poll(3, TimeUnit.SECONDS))
            val first = assertNotNull(signaling.clientSignals.poll(3, TimeUnit.SECONDS))
            val second = assertNotNull(signaling.clientSignals.poll(3, TimeUnit.SECONDS))
            val third = assertNotNull(signaling.clientSignals.poll(3, TimeUnit.SECONDS))

            assertEquals("quic_offer", first.getString("type"))
            assertEquals("quic_candidate", second.getString("type"))
            assertEquals(cand1, second.getString("candidate"))
            assertEquals("quic_candidate", third.getString("type"))
            assertEquals(cand2, third.getString("candidate"))

            // Deliver quic_answer from host and complete connection.
            signaling.sendServerSignal(
                socket,
                JSONObject()
                    .put("type", "quic_answer")
                    .put("ufrag", "hostU")
                    .put("pwd", "hostP")
                    .put("certSha256", "e".repeat(64))
                    .put("alpn", "ragent-quic-v1"),
            )

            val deadline = System.currentTimeMillis() + 3_000L
            while (createdEngine.handledSignals.isEmpty() && System.currentTimeMillis() < deadline) {
                kotlinx.coroutines.delay(10)
            }
            assertTrue(createdEngine.handledSignals.any { it.contains("quic_answer") })

            capturedListener.onConnected("p2p")
            val connectResult = connectJob.await()
            assertTrue(connectResult.isSuccess, "Expected connect() success, got ${connectResult.exceptionOrNull()}")
            assertTrue(transport.isOpen)
            assertEquals(P2PIceCarrier.P2P, transport.resolvedCarrier.value)

            val resp = transport.request(
                P2PHttpRequest(
                    id = "req-buffered-ok",
                    method = "GET",
                    path = "/api/ping",
                ),
            ).getOrThrow()
            assertEquals(200, resp.status)
            assertEquals("""{"bridge":"ok"}""", String(resp.decodedBodyBytes(), Charsets.UTF_8))
        } finally {
            releaseJoinAck.countDown()
            transport.close()
            bridge.shutdown()
            signaling.shutdown()
        }
    }

    @Test
    fun `GomobileQuicEngine warmUp is idempotent and safe without native library on JVM`() {
        GomobileQuicEngine.warmUp()
        GomobileQuicEngine.warmUp()
    }
}
