package com.andysagent.ragent.feature.workbench

import com.andysagent.ragent.core.model.RuntimeConnectionState
import com.andysagent.ragent.core.network.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.*
import kotlinx.serialization.json.*
import org.junit.After
import org.junit.Before
import org.junit.Test
import kotlin.test.*

@OptIn(ExperimentalCoroutinesApi::class)
class ProviderOAuthFlowTest {
    private val dispatcher = StandardTestDispatcher()
    @Before fun setup() { Dispatchers.setMain(dispatcher) }
    @After fun teardown() { Dispatchers.resetMain() }

    @Test fun `waits for code then opens once and confirms actual saved state`() = runTest(dispatcher) {
        val transport = OAuthTransport()
        val vm = WebParityViewModel(WebParityRepository(transport))
        vm.onEvent(WebParityEvent.OpenPage(WebParityPage.ModelProviders)); runCurrent()
        transport.requests.clear()
        vm.onEvent(WebParityEvent.StartProviderOAuth("codex", "Phone account")); runCurrent()
        assertNull(vm.state.value.externalUrl)
        assertEquals("", vm.state.value.providerOAuthJob!!.code)
        transport.code = "TEST-CODE"
        advanceTimeBy(1000); runCurrent()
        assertEquals("TEST-CODE", vm.state.value.providerOAuthJob!!.code)
        assertEquals("https://auth.openai.com/codex/device", vm.state.value.externalUrl)
        vm.onEvent(WebParityEvent.ClearExternalUrl)
        vm.onEvent(WebParityEvent.Refresh); runCurrent()
        assertEquals("login_1", vm.state.value.providerOAuthJob!!.id)
        advanceTimeBy(1000); runCurrent()
        assertNull(vm.state.value.externalUrl)
        assertFalse(vm.state.value.providerOAuthJob!!.terminal)
        transport.phase = "completed"
        advanceTimeBy(1000); runCurrent()
        assertEquals("completed", vm.state.value.providerOAuthJob!!.state)
        assertEquals("", vm.state.value.providerOAuthJob!!.code)
        assertFalse(vm.state.value.providerOAuthPolling)
        assertEquals(1, transport.requests.count { it.method == "POST" })
        assertTrue(transport.requests.any { it.path == "/api/native-providers" })
    }

    @Test fun `disconnected polling resumes same job without another login POST`() = runTest(dispatcher) {
        val transport = OAuthTransport().apply { failReads = true }
        val vm = WebParityViewModel(WebParityRepository(transport))
        vm.onEvent(WebParityEvent.StartProviderOAuth("codex", "Phone account")); runCurrent()
        advanceTimeBy(15_000); runCurrent()
        assertFalse(vm.state.value.providerOAuthPolling)
        assertNotNull(vm.state.value.error)
        vm.onEvent(WebParityEvent.StartProviderOAuth("codex", "Duplicate")); runCurrent()
        assertEquals(1, transport.requests.count { it.method == "POST" })
        transport.failReads = false; transport.phase = "completed"
        vm.onEvent(WebParityEvent.CheckProviderOAuth); runCurrent()
        assertEquals("completed", vm.state.value.providerOAuthJob!!.state)
        assertEquals(1, transport.requests.count { it.method == "POST" })
    }

    @Test fun `agy credential submission error is not cleared by non-terminal poll and strips newlines`() = runTest(dispatcher) {
        val transport = OAuthTransport().apply {
            agentType = "agy"
            phase = "awaiting-input"
            requiresInput = true
            url = "https://accounts.google.com/o/oauth2/v2/auth?state=agy-test"
            failInput = true
        }
        val vm = WebParityViewModel(WebParityRepository(transport))
        vm.onEvent(WebParityEvent.StartProviderOAuth("agy", "AGY account")); runCurrent()
        vm.onEvent(WebParityEvent.SubmitProviderOAuthCredential("http://localhost:43123/auth/callback?code=abc\r\n&state=xyz")); runCurrent()
        val inputReq = transport.requests.last { it.path.endsWith("/input") }
        assertEquals(
            "http://localhost:43123/auth/callback?code=abc&state=xyz",
            Json.parseToJsonElement(inputReq.body!!).jsonObject["credential"]!!.jsonPrimitive.content,
        )
        assertEquals("Invalid callback", vm.state.value.error)
        advanceTimeBy(2_000); runCurrent()
        assertEquals("Invalid callback", vm.state.value.error)
    }

    @Test fun `agy multi-line prose with spaces is rejected without concatenating into credential`() = runTest(dispatcher) {
        val transport = OAuthTransport().apply {
            agentType = "agy"
            phase = "awaiting-input"
            requiresInput = true
            url = "https://accounts.google.com/o/oauth2/v2/auth?state=agy-test"
        }
        val vm = WebParityViewModel(WebParityRepository(transport))
        vm.onEvent(WebParityEvent.StartProviderOAuth("agy", "AGY account")); runCurrent()
        vm.onEvent(WebParityEvent.SubmitProviderOAuthCredential("Copy this code:\n4/0AbCD-efGH")); runCurrent()
        assertTrue(transport.requests.none { it.path.endsWith("/input") })
        assertEquals("Credential must be a single line", vm.state.value.error)
    }

    @Test fun `transient poll failures recover without stopping monitorProviderOAuth`() = runTest(dispatcher) {
        val transport = OAuthTransport().apply { transientPollFailures = 2 }
        val vm = WebParityViewModel(WebParityRepository(transport))
        vm.onEvent(WebParityEvent.StartProviderOAuth("codex", "Phone account")); runCurrent()
        assertTrue(vm.state.value.providerOAuthPolling)
        assertNull(vm.state.value.error)
        advanceTimeBy(3_500); runCurrent()
        transport.phase = "completed"
        advanceTimeBy(1_500); runCurrent()
        assertEquals("completed", vm.state.value.providerOAuthJob!!.state)
        assertFalse(vm.state.value.providerOAuthPolling)
        assertNull(vm.state.value.error)
    }

    @Test fun `reauthentication targets original provider and does not create another slot`() = runTest(dispatcher) {
        val transport = OAuthTransport().apply { phase = "completed" }
        val vm = WebParityViewModel(WebParityRepository(transport))
        vm.onEvent(WebParityEvent.StartProviderOAuth("codex", "Existing", "provider-original")); runCurrent()
        val body = Json.parseToJsonElement(transport.requests.first().body!!).jsonObject
        assertEquals("provider-original", body["providerId"]!!.jsonPrimitive.content)
        assertEquals(true, body["replaceExisting"]!!.jsonPrimitive.boolean)
    }

    @Test fun `cancel racing save reads back completed rather than claiming cancelled`() = runTest(dispatcher) {
        val transport = OAuthTransport()
        val vm = WebParityViewModel(WebParityRepository(transport))
        vm.onEvent(WebParityEvent.StartProviderOAuth("codex", "Phone account")); runCurrent()
        transport.phase = "completed"
        vm.onEvent(WebParityEvent.CancelProviderOAuth); runCurrent()
        assertEquals("completed", vm.state.value.providerOAuthJob!!.state)
        assertEquals(1, transport.requests.count { it.method == "DELETE" })
    }

    @Test fun `server failure remains visible and never appears saved`() = runTest(dispatcher) {
        val transport = OAuthTransport().apply { phase = "failed" }
        val vm = WebParityViewModel(WebParityRepository(transport))
        vm.onEvent(WebParityEvent.StartProviderOAuth("codex", "Phone account")); runCurrent()
        assertEquals("failed", vm.state.value.providerOAuthJob!!.state)
        assertEquals("LOGIN_FINALIZE_FAILED: synthetic fixture", vm.state.value.error)
        assertTrue(transport.requests.none { it.path == "/api/native-providers" })
        assertNull(vm.state.value.externalUrl)
    }

    @Test fun `invalid unsafe URL or mismatched job cannot open browser`() = runTest(dispatcher) {
        val transport = OAuthTransport().apply { url = "http://untrusted.invalid/"; code = "TEST-CODE"; phase = "completed" }
        val job = WebParityRepository(transport).startProviderOAuth("codex", "QA")
        assertNull(job.url)
        assertFalse(job.canOpenBrowser)
        transport.jobId = "different"
        assertFailsWith<IllegalArgumentException> { WebParityRepository(transport).loadProviderOAuthJob("login_1") }
        assertFalse(job.toString().contains("TEST-CODE"))
    }
}

private class OAuthTransport : RagentTransport {
    override val connectionState = MutableStateFlow(RuntimeConnectionState.Connected)
    override val invalidations = emptyFlow<InvalidationHint>()
    override fun connectInvalidationSocket() = Unit
    override suspend fun close() = Unit
    val requests = mutableListOf<ApiRequest>()
    var agentType = "codex"
    var code = ""
    var phase = "pending"
    var jobId = "login_1"
    var url = "https://auth.openai.com/codex/device"
    var requiresInput = false
    var failReads = false
    var failInput = false
    var transientPollFailures = 0
    override suspend fun execute(request: ApiRequest): ApiResponse {
        requests += request
        if (request.path.endsWith("/input") && failInput) {
            return ApiResponse(400, """{"error":"Invalid callback"}""")
        }
        if (request.path.startsWith("/api/native-provider-oauth/jobs")) {
            if (request.method == "GET") {
                if (failReads) return ApiResponse(503, "{}")
                if (transientPollFailures > 0) {
                    transientPollFailures--
                    return ApiResponse(503, "{}")
                }
            }
            return ApiResponse(200, buildJsonObject { put("job", buildJsonObject {
                put("id", jobId); put("agentType", agentType); put("state", if (request.method == "POST") "pending" else phase)
                put("url", url); put("code", code); put("requiresInput", requiresInput)
                put("providerId", if (phase == "completed") "saved-provider" else "")
                if (phase == "failed") put("error", "LOGIN_FINALIZE_FAILED: synthetic fixture")
            }) }.toString())
        }
        return ApiResponse(200, "{}")
    }
}
