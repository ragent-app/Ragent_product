package com.andysagent.ragent.feature.organization.ui

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.andysagent.ragent.core.designsystem.AgentoTextField
import com.andysagent.ragent.core.network.RagentTransport
import com.andysagent.ragent.core.network.ApiRequest
import com.andysagent.ragent.feature.organization.data.OrganizationNodeDto
import java.util.UUID
import kotlinx.coroutines.launch
import kotlinx.serialization.json.*

@Composable
fun TeamMessagesScreen(transport: RagentTransport, organizationId: String, nodes: List<OrganizationNodeDto>, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var recipient by remember(organizationId) { mutableStateOf<OrganizationNodeDto?>(null) }
    var messages by remember(organizationId) { mutableStateOf<JsonArray?>(null) }
    var body by remember(organizationId) { mutableStateOf("") }
    var deadline by remember(organizationId) { mutableStateOf("") }
    var workItemId by remember(organizationId) { mutableStateOf("") }
    var status by remember(organizationId) { mutableStateOf("Choose a recipient. Messages are informational only.") }
    var pending by remember(organizationId) { mutableStateOf<JsonObject?>(null) }
    var pendingEscalation by remember(organizationId) { mutableStateOf<Pair<String, String>?>(null) }
    var sending by remember(organizationId) { mutableStateOf(false) }
    BackHandler(enabled = recipient != null) {
        recipient = null
        messages = null
        pending = null
        pendingEscalation = null
    }
    suspend fun request(nodeId: String, command: JsonObject? = null): JsonObject {
        val path = "/api/organizations/${Uri.encode(organizationId)}/factory/nodes/${Uri.encode(nodeId)}/messages"
        val response = transport.execute(ApiRequest(method = if (command == null) "GET" else "POST", path = path,
            body = command?.toString(), contentType = if (command == null) null else "application/json"))
        val data = Json.parseToJsonElement(response.body).jsonObject
        if (!response.isSuccessful) error(data["error"]?.jsonPrimitive?.contentOrNull ?: "HTTP ${response.statusCode}")
        return data
    }
    suspend fun refresh(nodeId: String) {
        runCatching { request(nodeId) }.onSuccess { messages = it["messages"]?.jsonArray; status = "Queued delivery is not a reply." }
            .onFailure { messages = null; status = "Messages unavailable: ${it.message}" }
    }
    suspend fun submit(nodeId: String, command: JsonObject) {
        if (sending) return
        sending = true
        pending = command; status = "Sending…"
        try {
            runCatching { request(nodeId, command) }.onSuccess { pending = null; body = ""; refresh(nodeId); status = "Message queued: ${it["message"]?.jsonObject?.get("deliveryState")}" }
                .onFailure { status = "Not confirmed: ${it.message}. Retry uses the same message ID." }
        } finally {
            sending = false
        }
    }
    suspend fun escalate(nodeId: String, messageId: String, key: String) {
        pendingEscalation = messageId to key; status = "Submitting escalation…"
        runCatching {
            val path = "/api/organizations/${Uri.encode(organizationId)}/factory/nodes/${Uri.encode(nodeId)}/messages/${Uri.encode(messageId)}/escalate"
            val command = buildJsonObject { put("idempotencyKey", key) }
            val response = transport.execute(ApiRequest(method = "POST", path = path, body = command.toString(), contentType = "application/json"))
            val data = Json.parseToJsonElement(response.body).jsonObject
            if (!response.isSuccessful) error(data["error"]?.jsonPrimitive?.contentOrNull ?: "HTTP ${response.statusCode}")
            data
        }.onSuccess { pendingEscalation = null; refresh(nodeId); status = "Escalation ${it["message"]?.jsonObject?.get("deliveryState")}; original request remains unanswered." }
            .onFailure { status = "Escalation not confirmed: ${it.message}. Retry uses the same request." }
    }
    Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding().verticalScroll(rememberScrollState())) {
        TextButton(onClick = { if (recipient != null) { recipient = null; messages = null; pending = null; pendingEscalation = null } else onBack() }) { Text("Back") }
        Text("Team messages")
        Text(status)
        val selected = recipient
        if (selected == null) nodes.forEach { node -> TextButton(onClick = { recipient = node; scope.launch { refresh(node.id) } }) { Text(node.displayName.ifBlank { node.id }) } }
        else {
            Text("To ${selected.displayName.ifBlank { selected.id }}")
            messages?.forEach { element ->
                val message = element.jsonObject
                Text("${message["createdAt"]} · ${if (message["deliveryState"]?.jsonPrimitive?.contentOrNull == "delivered") "Delivered to Run" else message["deliveryState"]} · ${message["requestState"] ?: "information"} · ${message["body"]} · ${message["reply"] ?: ""} · escalation ${message["escalation"] ?: "none"}")
                val id = message["messageId"]?.jsonPrimitive?.contentOrNull
                if (id != null && message["requestState"]?.jsonPrimitive?.contentOrNull == "overdue" && message["escalation"] == null) {
                    TextButton(enabled = pendingEscalation == null || pendingEscalation?.first == id, onClick = { val key=pendingEscalation?.takeIf { it.first == id }?.second ?: UUID.randomUUID().toString(); scope.launch { escalate(selected.id, id, key) } }) { Text("Escalate to manager") }
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                AgentoTextField(value = body, onValueChange = { if (it.length <= 4000) body = it }, label = "Information", singleLine = false, showLabelWhenFilled = true)
                AgentoTextField(value = workItemId, onValueChange = { if (it.length <= 255) workItemId = it }, label = "Work item ID (optional)", showLabelWhenFilled = true)
                AgentoTextField(value = deadline, onValueChange = { if (it.length <= 40) deadline = it }, label = "Reply deadline UTC (YYYY-MM-DDTHH:MM:SS.sssZ, optional)", showLabelWhenFilled = true)
            }
            TextButton(enabled = !sending, onClick = {
                if (body.isNotBlank()) {
                    val command = buildJsonObject { put("body", body); put("requestType", "information"); put("idempotencyKey", UUID.randomUUID().toString()); if(workItemId.isNotBlank()) put("workItemId",workItemId.trim()) }
                    scope.launch { submit(selected.id, command) }
                }
            }) { Text("Send information") }
            TextButton(enabled = !sending, onClick = {
                if (body.isNotBlank()) {
                    val command = buildJsonObject { put("body", body); put("requestType", "required_response"); put("idempotencyKey", UUID.randomUUID().toString()); if(workItemId.isNotBlank()) put("workItemId",workItemId.trim()); if(deadline.isNotBlank()) put("respondBy",deadline.trim()) }
                    scope.launch { submit(selected.id, command) }
                }
            }) { Text("Request a reply") }
            if (pending != null) TextButton(enabled = !sending, onClick = { pending?.let { scope.launch { submit(selected.id, it) } } }) { Text("Retry same message") }
            pendingEscalation?.let { (messageId,key) -> TextButton(onClick = { scope.launch { escalate(selected.id,messageId,key) } }) { Text("Retry same escalation") } }
            TextButton(onClick = { scope.launch { refresh(selected.id) } }) { Text("Refresh") }
        }
    }
}
