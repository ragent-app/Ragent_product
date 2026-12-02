package com.andysagent.ragent.feature.workbench

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.room.Room
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.andysagent.ragent.core.agentui.AgentComposer
import com.andysagent.ragent.core.agentui.R as AgentUiR
import com.andysagent.ragent.core.database.RagentDatabase
import com.andysagent.ragent.core.designsystem.RagentTheme
import com.andysagent.ragent.core.domain.RoomSessionRepository
import com.andysagent.ragent.core.domain.RuntimeSelection
import com.andysagent.ragent.core.model.RuntimeCatalog
import com.andysagent.ragent.core.model.RuntimeToolOption
import com.andysagent.ragent.core.network.ApiRequest
import com.andysagent.ragent.core.network.OkHttpRagentTransport
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ApprovalModeDeviceTest {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun composerEffortPopoverSwitchesRiskModesAndRespectsPolicyLockOnDevice() {
        val currentRiskMode = mutableStateOf("safe")
        val lockedState = mutableStateOf(false)
        val callbackModes = mutableListOf<String>()
        val catalog = RuntimeCatalog(
            listOf(RuntimeToolOption(id = "codex", label = "Codex")),
        )

        rule.setContent {
            RagentTheme {
                var text by remember { mutableStateOf("") }
                var expanded by remember { mutableStateOf(true) }
                var effortOpen by remember { mutableStateOf(false) }
                Box(
                    modifier = Modifier.fillMaxSize().padding(16.dp),
                    contentAlignment = Alignment.BottomCenter,
                ) {
                    AgentComposer(
                        value = text,
                        onValueChange = { text = it },
                        onSend = {},
                        onStop = {},
                        working = false,
                        onAddAttachment = {},
                        modifier = Modifier.fillMaxWidth(),
                        runtimeTool = "codex",
                        runtimeModel = "gpt-5",
                        runtimeCatalog = catalog,
                        riskMode = currentRiskMode.value,
                        riskModeLocked = lockedState.value,
                        onSelectRiskMode = { selected ->
                            callbackModes.add(selected)
                            currentRiskMode.value = selected
                        },
                        effortPickerOpen = effortOpen,
                        onOpenEffortPicker = { effortOpen = true },
                        onCloseEffortPicker = { effortOpen = false },
                        expanded = expanded,
                        onExpandedChange = { expanded = it },
                    )
                }
            }
        }

        rule.waitForIdle()
        rule.onNodeWithTag("composer-effort-action").assertIsDisplayed().performClick()
        rule.waitForIdle()

        rule.onNodeWithTag("composer-effort-picker").assertIsDisplayed()
        rule.onNodeWithText(rule.activity.getString(AgentUiR.string.agentui_approval_mode_next_message_hint))
            .assertIsDisplayed()

        listOf("recommended", "conservative-auto", "full-auto").forEach { mode ->
            rule.onNodeWithTag("composer-risk-mode-$mode")
                .assertIsDisplayed()
                .assertIsEnabled()
                .performClick()
            rule.waitForIdle()
            assertEquals(mode, currentRiskMode.value)
        }
        assertEquals(listOf("recommended", "conservative-auto", "full-auto"), callbackModes)

        lockedState.value = true
        rule.waitForIdle()
        rule.onNodeWithText(rule.activity.getString(AgentUiR.string.agentui_approval_mode_locked_hint))
            .assertIsDisplayed()
        rule.onNodeWithTag("composer-risk-mode-safe").assertIsNotEnabled()
        rule.onNodeWithTag("composer-risk-mode-recommended").assertIsNotEnabled()
        rule.onNodeWithTag("composer-risk-mode-full-auto").assertIsNotEnabled()
    }

    @Test
    fun composerSwitchUpdatesLegacyAndFreshSessionsAgainstLiveServerOverAdbReverse() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("liveApprovalModeBridge") == "true")
        val baseUrl = args.getString("liveApprovalModeUrl")?.takeIf { it.isNotBlank() }
            ?: "http://127.0.0.1:18668"
        val authToken = args.getString("liveApprovalModeToken")?.takeIf { it.isNotBlank() }

        val transport = OkHttpRagentTransport({ baseUrl }, { authToken })
        val database = Room.inMemoryDatabaseBuilder(rule.activity, RagentDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        val repository = RoomSessionRepository(database, transport)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

        val activeSessionId = mutableStateOf("sess-legacy-priv-claude")
        val currentRiskMode = mutableStateOf("safe")
        val currentTool = mutableStateOf("claude")
        val persistCount = AtomicInteger(0)
        val persistFailure = AtomicReference<Throwable?>(null)
        val catalog = RuntimeCatalog(
            listOf(
                RuntimeToolOption(id = "codex", label = "Codex"),
                RuntimeToolOption(id = "claude", label = "Claude Code"),
                RuntimeToolOption(id = "fake-claude-bidi", label = "Fake Claude Bidi"),
            ),
        )

        try {
            runBlocking { repository.refreshSessions() }
            val privInitial = runBlocking { repository.loadSessionRuntimeSelection("sess-legacy-priv-claude") }
            assertNotNull(privInitial)
            assertEquals("safe", privInitial!!.riskMode)
            assertEquals("claude", privInitial.tool)
            assertFalse(privInitial.workbenchExecutionPolicyLocked)

            rule.setContent {
                RagentTheme {
                    var text by remember { mutableStateOf("") }
                    var expanded by remember { mutableStateOf(true) }
                    var effortOpen by remember { mutableStateOf(false) }
                    Box(
                        modifier = Modifier.fillMaxSize().padding(16.dp),
                        contentAlignment = Alignment.BottomCenter,
                    ) {
                        AgentComposer(
                            value = text,
                            onValueChange = { text = it },
                            onSend = {},
                            onStop = {},
                            working = false,
                            onAddAttachment = {},
                            modifier = Modifier.fillMaxWidth(),
                            runtimeTool = currentTool.value.ifBlank { "codex" },
                            runtimeModel = "fake-model",
                            runtimeCatalog = catalog,
                            riskMode = currentRiskMode.value,
                            riskModeLocked = false,
                            onSelectRiskMode = { selected ->
                                val targetSession = activeSessionId.value
                                currentRiskMode.value = selected
                                val expectedCount = persistCount.get() + 1
                                scope.launch {
                                    try {
                                        repository.updateSessionRiskMode(targetSession, selected)
                                    } catch (error: Throwable) {
                                        persistFailure.set(error)
                                    } finally {
                                        persistCount.compareAndSet(expectedCount - 1, expectedCount)
                                    }
                                }
                            },
                            effortPickerOpen = effortOpen,
                            onOpenEffortPicker = { effortOpen = true },
                            onCloseEffortPicker = { effortOpen = false },
                            expanded = expanded,
                            onExpandedChange = { expanded = it },
                        )
                    }
                }
            }

            rule.waitForIdle()
            rule.onNodeWithTag("composer-effort-action").assertIsDisplayed().performClick()
            rule.waitForIdle()

            // 1. Legacy privilegedMode Claude session -> switch mid-session to full-auto via Samsung UI click.
            rule.onNodeWithTag("composer-risk-mode-full-auto").assertIsEnabled().performClick()
            rule.waitUntil(15_000) { persistCount.get() >= 1 }
            persistFailure.get()?.let { throw it }

            val privAfter = runBlocking { repository.loadSessionRuntimeSelection("sess-legacy-priv-claude") }
            assertEquals("full-auto", privAfter?.riskMode)
            val privSessionResp = runBlocking { transport.execute(ApiRequest("GET", "/api/sessions/sess-legacy-priv-claude")) }
            assertEquals(200, privSessionResp.statusCode)
            val privSessionJson = JSONObject(privSessionResp.body).getJSONObject("session")
            assertEquals("full-auto", privSessionJson.getString("effectiveRiskMode"))
            assertTrue(privSessionJson.getBoolean("riskModeExplicit"))
            assertFalse(privSessionJson.optBoolean("privilegedMode", false))

            // 2. Legacy unmarked full-auto Codex session -> starts migrated to recommended, switches to full-auto.
            val codexInitial = runBlocking { repository.loadSessionRuntimeSelection("sess-legacy-fullauto-codex") }
            assertEquals("recommended", codexInitial?.riskMode)
            rule.runOnUiThread {
                activeSessionId.value = "sess-legacy-fullauto-codex"
                currentTool.value = codexInitial?.tool ?: "codex"
                currentRiskMode.value = codexInitial?.riskMode ?: "recommended"
            }
            rule.waitForIdle()
            rule.onNodeWithTag("composer-risk-mode-full-auto").assertIsEnabled().performClick()
            rule.waitUntil(15_000) { persistCount.get() >= 2 }
            persistFailure.get()?.let { throw it }
            assertEquals(
                "full-auto",
                runBlocking { repository.loadSessionRuntimeSelection("sess-legacy-fullauto-codex") }?.riskMode,
            )

            // 3. Legacy empty-tool session -> starts in safe, switches cleanly to recommended then conservative-auto.
            val emptyToolInitial = runBlocking { repository.loadSessionRuntimeSelection("sess-legacy-empty-tool") }
            assertEquals("safe", emptyToolInitial?.riskMode)
            rule.runOnUiThread {
                activeSessionId.value = "sess-legacy-empty-tool"
                currentTool.value = emptyToolInitial?.tool.orEmpty()
                currentRiskMode.value = emptyToolInitial?.riskMode ?: "safe"
            }
            rule.waitForIdle()
            rule.onNodeWithTag("composer-risk-mode-recommended").assertIsEnabled().performClick()
            rule.waitUntil(15_000) { persistCount.get() >= 3 }
            persistFailure.get()?.let { throw it }
            assertEquals(
                "recommended",
                runBlocking { repository.loadSessionRuntimeSelection("sess-legacy-empty-tool") }?.riskMode,
            )
            rule.onNodeWithTag("composer-risk-mode-conservative-auto").assertIsEnabled().performClick()
            rule.waitUntil(15_000) { persistCount.get() >= 4 }
            persistFailure.get()?.let { throw it }
            assertEquals(
                "conservative-auto",
                runBlocking { repository.loadSessionRuntimeSelection("sess-legacy-empty-tool") }?.riskMode,
            )

            // 4. Fresh session: send turn, wait completion via stub runner or fixture, switch to full-auto,
            //    edit-resend + regenerate, and confirm server-side state persists full-auto.
            val freshInitial = runBlocking { repository.loadSessionRuntimeSelection("sess-fresh-claude") }
            val freshSend = runBlocking {
                transport.execute(
                    ApiRequest(
                        method = "POST",
                        path = "/api/sessions/sess-fresh-claude/messages",
                        body = JSONObject()
                            .put("requestId", "req-samsung-fresh-1")
                            .put("text", "Initial safe-mode message from Samsung")
                            .apply {
                                freshInitial?.tool?.takeIf { it.isNotBlank() }?.let { put("tool", it) }
                                freshInitial?.model?.takeIf { it.isNotBlank() }?.let { put("model", it) }
                            }
                            .toString(),
                    ),
                )
            }
            assertTrue("Expected 200/202, got ${freshSend.statusCode}: ${freshSend.body}", freshSend.statusCode in listOf(200, 202))
            val initialRunId = JSONObject(freshSend.body).getJSONObject("run").getString("id")
            var initialRunState = ""
            var initialRunBody = ""
            rule.waitUntil(25_000) {
                val runResp = runBlocking { transport.execute(ApiRequest("GET", "/api/runs/$initialRunId")) }
                if (runResp.statusCode != 200) return@waitUntil false
                initialRunBody = runResp.body
                initialRunState = JSONObject(initialRunBody).getJSONObject("run").getString("state")
                initialRunState in setOf("completed", "failed", "cancelled")
            }
            assertEquals("Run failed: $initialRunBody", "completed", initialRunState)

            rule.runOnUiThread {
                activeSessionId.value = "sess-fresh-claude"
                currentTool.value = freshInitial?.tool?.ifBlank { "fake-claude-bidi" } ?: "fake-claude-bidi"
                currentRiskMode.value = freshInitial?.riskMode ?: "recommended"
            }
            rule.waitForIdle()
            rule.onNodeWithTag("composer-risk-mode-full-auto").assertIsEnabled().performClick()
            rule.waitUntil(15_000) { persistCount.get() >= 5 }
            persistFailure.get()?.let { throw it }

            val fullAutoSelection = runBlocking { repository.loadSessionRuntimeSelection("sess-fresh-claude") }
            assertEquals("full-auto", fullAutoSelection?.riskMode)

            runBlocking {
                repository.resendEditedMessage(
                    sessionId = "sess-fresh-claude",
                    parentRequestId = "req-samsung-fresh-1",
                    prompt = "Edited full-auto message",
                    selection = fullAutoSelection ?: RuntimeSelection(
                        tool = "claude",
                        providerProfile = null,
                        model = "fake-model",
                        effort = null,
                        riskMode = "full-auto",
                    ),
                    requestId = "req-samsung-resend-auto",
                )
            }
            rule.waitUntil(25_000) {
                val eventsResp = runBlocking { transport.execute(ApiRequest("GET", "/api/sessions/sess-fresh-claude/events?filter=all")) }
                if (eventsResp.statusCode != 200) return@waitUntil false
                val events = JSONObject(eventsResp.body).optJSONArray("events") ?: return@waitUntil false
                var resendRunId: String? = null
                for (i in 0 until events.length()) {
                    val ev = events.getJSONObject(i)
                    if (ev.optString("requestId") == "req-samsung-resend-auto" && ev.optString("runId").isNotBlank()) {
                        resendRunId = ev.optString("runId")
                        break
                    }
                }
                if (resendRunId.isNullOrBlank()) return@waitUntil false
                val runResp = runBlocking { transport.execute(ApiRequest("GET", "/api/runs/$resendRunId")) }
                runResp.statusCode == 200 && JSONObject(runResp.body).getJSONObject("run").getString("state") == "completed"
            }

            runBlocking {
                repository.regenerateMessage(
                    sessionId = "sess-fresh-claude",
                    parentRequestId = "req-samsung-resend-auto",
                    requestId = "req-samsung-regen-auto",
                )
            }
            rule.waitUntil(25_000) {
                val eventsResp = runBlocking { transport.execute(ApiRequest("GET", "/api/sessions/sess-fresh-claude/events?filter=all")) }
                if (eventsResp.statusCode != 200) return@waitUntil false
                val events = JSONObject(eventsResp.body).optJSONArray("events") ?: return@waitUntil false
                var regenRunId: String? = null
                for (i in 0 until events.length()) {
                    val ev = events.getJSONObject(i)
                    if (ev.optString("requestId") == "req-samsung-regen-auto" && ev.optString("runId").isNotBlank()) {
                        regenRunId = ev.optString("runId")
                        break
                    }
                }
                if (regenRunId.isNullOrBlank()) return@waitUntil false
                val runResp = runBlocking { transport.execute(ApiRequest("GET", "/api/runs/$regenRunId")) }
                runResp.statusCode == 200 && JSONObject(runResp.body).getJSONObject("run").getString("state") == "completed"
            }
            val resendSessionResp = runBlocking { transport.execute(ApiRequest("GET", "/api/sessions/sess-fresh-claude")) }
            assertEquals(200, resendSessionResp.statusCode)
            assertEquals("full-auto", JSONObject(resendSessionResp.body).getJSONObject("session").getString("effectiveRiskMode"))
            assertTrue(JSONObject(resendSessionResp.body).getJSONObject("session").getBoolean("riskModeExplicit"))
        } finally {
            scope.cancel()
            runBlocking {
                repository.close()
                transport.close()
            }
            database.close()
        }
    }
}
