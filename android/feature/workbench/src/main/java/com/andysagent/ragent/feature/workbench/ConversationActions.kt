package com.andysagent.ragent.feature.workbench

import android.Manifest
import android.content.pm.PackageManager
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.remember
import com.andysagent.ragent.core.agentui.AgentConnectionStatus
import com.andysagent.ragent.core.agentui.ConversationSheetAction
import com.andysagent.ragent.core.agentui.ConversationSheetGroup
import com.andysagent.ragent.core.agentui.ConversationSheetTitle
import com.andysagent.ragent.core.designsystem.AgentoFrostedModalBottomSheet
import com.andysagent.ragent.core.designsystem.AgentoSearchField
import com.andysagent.ragent.core.designsystem.AgentoSpacing
import com.andysagent.ragent.core.designsystem.AgentoWebGlyph
import com.andysagent.ragent.core.designsystem.LocalModalBottomSheetDismiss
import com.andysagent.ragent.core.designsystem.LocalRagentColors
import java.io.File

@Composable
internal fun DraftProjectSheet(
    state: WorkbenchUiState,
    device: String?,
    onDismiss: () -> Unit,
    onPick: (String?) -> Unit,
    onCreate: () -> Unit,
) {
    AgentoFrostedModalBottomSheet(onDismissRequest = onDismiss, backdropLayer = null) {
        val dismiss = LocalModalBottomSheetDismiss.current ?: onDismiss
        val colors = LocalRagentColors.current
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(horizontal = AgentoSpacing.ConversationGutter, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            ConversationSheetTitle(stringResource(R.string.chat_run_target), stringResource(R.string.ct_close), dismiss)
            if (!device.isNullOrBlank()) {
                Text(stringResource(R.string.ct_device), Modifier.padding(start = 12.dp, top = 8.dp),
                    style = MaterialTheme.typography.bodyMedium, color = colors.secondaryContent)
                ConversationSheetGroup {
                    ConversationSheetAction(device, AgentoWebGlyph.Monitor,
                        if (state.connection == AgentConnectionStatus.Connected) stringResource(R.string.ct_connected) else null, first = true)
                }
            }
            Text(stringResource(R.string.ct_project), Modifier.padding(start = 12.dp, top = 16.dp),
                style = MaterialTheme.typography.bodyMedium, color = colors.secondaryContent)
            ConversationSheetGroup {
                state.projects.forEachIndexed { index, project ->
                    ConversationSheetAction(project.name, first = index == 0, selected = state.draftProjectId == project.id) {
                        onPick(project.id)
                        dismiss()
                    }
                }
                ConversationSheetAction(stringResource(R.string.chat_new_project), AgentoWebGlyph.FolderPlus,
                    first = state.projects.isEmpty()) {
                    dismiss()
                    onCreate()
                }
            }
            if (state.draftProjectId != null) {
                ConversationSheetAction(stringResource(R.string.ct_clear), first = true, selected = false) {
                    onPick(null)
                    dismiss()
                }
            }
        }
    }
}

@Composable
internal fun ConversationMenu(
    onDismiss: () -> Unit,
    onNew: (() -> Unit)?,
    onRename: () -> Unit,
    onFind: () -> Unit,
    onCopyId: (() -> Unit)?,
    onDetails: () -> Unit,
    onTeam: () -> Unit,
    onArchive: (() -> Unit)?,
    onReport: () -> Unit,
    onDelete: (() -> Unit)?,
) {
    var afterDismiss by remember { mutableStateOf<(() -> Unit)?>(null) }
    AgentoFrostedModalBottomSheet(onDismissRequest = {
        onDismiss()
        afterDismiss?.invoke()
    }, backdropLayer = null) {
        val dismiss = LocalModalBottomSheetDismiss.current ?: onDismiss
        fun select(action: () -> Unit) {
            if (afterDismiss != null) return
            afterDismiss = action
            dismiss()
        }
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(horizontal = AgentoSpacing.ConversationGutter, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            ConversationSheetTitle(stringResource(R.string.ct_menu), stringResource(R.string.ct_close), dismiss)
            ConversationSheetGroup {
                if (onNew != null) ConversationSheetAction(stringResource(R.string.ct_new), AgentoWebGlyph.Edit, first = true) { select(onNew) }
                ConversationSheetAction(stringResource(R.string.ct_rename), AgentoWebGlyph.Edit, first = onNew == null) { select(onRename) }
                ConversationSheetAction(stringResource(R.string.ct_find), AgentoWebGlyph.Search) { select(onFind) }
                if (onCopyId != null) ConversationSheetAction(stringResource(R.string.workbench_session_copy_id),
                    AgentoWebGlyph.Copy, selected = false) { select(onCopyId) }
            }
            ConversationSheetGroup {
                ConversationSheetAction(stringResource(R.string.ct_details), AgentoWebGlyph.UsageStats, first = true) { select(onDetails) }
                ConversationSheetAction(stringResource(R.string.ct_team), AgentoWebGlyph.Users) { select(onTeam) }
            }
            ConversationSheetGroup {
                if (onArchive != null) ConversationSheetAction(stringResource(R.string.archive_chat), AgentoWebGlyph.Archive, first = true) { select(onArchive) }
                ConversationSheetAction(stringResource(R.string.ct_report), AgentoWebGlyph.Report, first = onArchive == null) { select(onReport) }
                if (onDelete != null) ConversationSheetAction(stringResource(R.string.workbench_session_delete),
                    AgentoWebGlyph.Trash, destructive = true) { select(onDelete) }
            }
        }
    }
}

@Composable
internal fun ConversationFindSheet(
    turns: List<TurnGroup>,
    onDismiss: () -> Unit,
    onResult: (Int) -> Unit,
    hasOlder: Boolean,
    loading: Boolean,
    onOlder: () -> Unit,
) {
    var query by rememberSaveable { mutableStateOf("") }
    val results = remember(query, turns) {
        val needle = query.trim()
        if (needle.isBlank()) emptyList() else turns.flatMapIndexed { index, turn ->
            val messages = buildList {
                turn.userPrompt?.let { add(it.text.readablePrompt()) }
                turn.agentMessages.forEach { message ->
                    add(message.text)
                    // A completed question now owns the answer instead of a separate user bubble.
                    message.asyncQuestions.forEach { question ->
                        if (question.isAnswered && !question.isSecret) {
                            question.answeredText?.takeIf { it.isNotBlank() && !message.text.contains(it) }?.let { add(it) }
                        }
                    }
                }
                turn.plans.forEach { plan ->
                    add(plan.title)
                    if (plan.bodyMarkdown.isNotBlank()) add(plan.bodyMarkdown)
                    else plan.items.forEach { add(it.text) }
                }
                turn.finalAnswer?.let { add(it.text) }
                turn.streamingAnswer?.let { add(it.text) }
            }
            messages.distinct().mapNotNull { text ->
                val start = text.indexOf(needle, ignoreCase = true)
                if (start < 0) null else index to text.substring((start - 45).coerceAtLeast(0), (start + needle.length + 80).coerceAtMost(text.length))
            }
        }.asReversed()
    }
    AgentoFrostedModalBottomSheet(onDismissRequest = onDismiss, backdropLayer = null) {
        val dismiss = LocalModalBottomSheetDismiss.current ?: onDismiss
        Column(
            Modifier.fillMaxWidth().imePadding().padding(horizontal = AgentoSpacing.ConversationGutter, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            ConversationSheetTitle(stringResource(R.string.ct_find), stringResource(R.string.ct_close), dismiss)
            AgentoSearchField(query, { query = it })
            LazyColumn(Modifier.weight(1f, fill = false).fillMaxWidth()) {
                if (query.isNotBlank() && results.isEmpty()) item {
                    Text(stringResource(R.string.ct_empty), color = LocalRagentColors.current.secondaryContent)
                }
                items(results) { (index, snippet) ->
                    ConversationSheetAction(snippet, selected = false) {
                        dismiss()
                        onResult(index)
                    }
                }
                if (hasOlder) item {
                    ConversationSheetAction(stringResource(R.string.ct_older), first = true, onClick = if (loading) null else onOlder)
                }
            }
        }
    }
}

/** A camera result is valid only in the conversation that requested it. */
@Composable
internal fun rememberConversationCamera(
    targetId: String?,
    sessionId: String?,
    onResult: (ComposerAttachment) -> Unit,
): () -> Unit {
    val context = LocalContext.current
    var imageName by rememberSaveable(targetId, sessionId) { mutableStateOf<String?>(null) }
    val directory = File(context.cacheDir, "shared/camera")
    fun cameraError() {
        Toast.makeText(context, R.string.chat_camera_unavailable, Toast.LENGTH_SHORT).show()
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
        val name = imageName
        imageName = null
        if (name != null) {
            val file = File(directory, name)
            if (saved && file.length() > 0L) {
                val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
                onResult(ComposerAttachment(name = name, mimeType = "image/jpeg", sizeBytes = file.length(), localPath = uri.toString()))
            } else file.delete()
        }
    }
    fun takePhoto() {
        runCatching {
            directory.mkdirs()
            val file = File.createTempFile("capture-", ".jpg", directory)
            imageName = file.name
            camera.launch(FileProvider.getUriForFile(context, "${context.packageName}.files", file))
        }.onFailure {
            imageName?.let { File(directory, it).delete() }
            imageName = null
            cameraError()
        }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) takePhoto() else cameraError()
    }
    return {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            takePhoto()
        } else permission.launch(Manifest.permission.CAMERA)
    }
}
