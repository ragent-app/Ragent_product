package com.andysagent.ragent.update

import android.app.Activity
import android.content.Context
import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import com.andysagent.ragent.BuildConfig
import com.andysagent.ragent.feature.workbench.AppUpdatePhase
import com.andysagent.ragent.feature.workbench.AppUpdateUiState
import com.andysagent.ragent.feature.workbench.R as WorkbenchR
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

object AppUpdateEngineFactory {
    fun create(
        context: Context,
        @Suppress("UNUSED_PARAMETER") scope: CoroutineScope,
        playUpdateLauncher: ActivityResultLauncher<IntentSenderRequest>,
        @Suppress("UNUSED_PARAMETER") unknownSourcesLauncher: ActivityResultLauncher<Intent>,
    ): AppUpdateEngine = PlayAppUpdateEngine(
        context = context.applicationContext,
        playUpdateLauncher = playUpdateLauncher,
    )
}

private class PlayAppUpdateEngine(
    private val context: Context,
    private val playUpdateLauncher: ActivityResultLauncher<IntentSenderRequest>,
) : AppUpdateEngine {
    private val prefs = AppUpdatePreferences(context)
    private val appUpdateManager = AppUpdateManagerFactory.create(context)

    private val _state = MutableStateFlow(
        AppUpdateUiState(
            channelLabel = "Google Play",
            isPlayChannel = true,
        ),
    )
    override val state: StateFlow<AppUpdateUiState> = _state.asStateFlow()

    @Volatile private var pendingInfo: AppUpdateInfo? = null
    @Volatile private var pendingUpdateType: Int = AppUpdateType.FLEXIBLE
    @Volatile private var currentActivity: ComponentActivity? = null

    private val installListener = InstallStateUpdatedListener { installState ->
        when (installState.installStatus()) {
            InstallStatus.DOWNLOADING -> {
                val total = installState.totalBytesToDownload()
                val pct = if (total > 0L) {
                    ((installState.bytesDownloaded() * 100L) / total).toInt().coerceIn(0, 100)
                } else null
                _state.update {
                    it.copy(
                        phase = AppUpdatePhase.Downloading,
                        downloadProgress = pct,
                        showPromptDialog = false,
                    )
                }
            }
            InstallStatus.DOWNLOADED -> {
                _state.update {
                    it.copy(
                        phase = AppUpdatePhase.Downloaded,
                        downloadProgress = 100,
                        showPromptDialog = true,
                    )
                }
            }
            InstallStatus.INSTALLING -> {
                _state.update {
                    it.copy(
                        phase = AppUpdatePhase.Installing,
                        showPromptDialog = false,
                    )
                }
            }
            InstallStatus.FAILED -> {
                _state.update {
                    it.copy(
                        phase = AppUpdatePhase.Error,
                        downloadProgress = null,
                        errorMessage = context.getString(WorkbenchR.string.app_update_status_error),
                        showPromptDialog = false,
                    )
                }
            }
            InstallStatus.CANCELED -> {
                _state.update {
                    it.copy(
                        phase = if (pendingInfo != null) AppUpdatePhase.Available else AppUpdatePhase.Idle,
                        downloadProgress = null,
                        showPromptDialog = false,
                    )
                }
            }
            else -> Unit
        }
    }

    init {
        appUpdateManager.registerListener(installListener)
    }

    override fun checkForUpdates(manual: Boolean) {
        if (!manual && BuildConfig.DEBUG) return
        val now = System.currentTimeMillis()
        if (!manual && !AppUpdatePolicy.shouldAutoCheck(now, prefs.lastCheckAtMs())) return
        if (manual) {
            _state.update { it.copy(phase = AppUpdatePhase.Checking, errorMessage = null) }
        }
        appUpdateManager.appUpdateInfo
            .addOnSuccessListener { info ->
                prefs.recordCheck(System.currentTimeMillis())
                if (info.installStatus() == InstallStatus.DOWNLOADED) {
                    pendingInfo = info
                    _state.update {
                        it.copy(
                            phase = AppUpdatePhase.Downloaded,
                            latestVersionCode = info.availableVersionCode().toLong(),
                            downloadProgress = 100,
                            showPromptDialog = true,
                        )
                    }
                    return@addOnSuccessListener
                }
                if (info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE) {
                    val useImmediate = AppUpdatePolicy.shouldUseImmediatePlayUpdate(
                        updatePriority = info.updatePriority(),
                        isImmediateAllowed = info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE),
                    )
                    val selectedType = when {
                        useImmediate -> AppUpdateType.IMMEDIATE
                        info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE) -> AppUpdateType.FLEXIBLE
                        info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE) -> AppUpdateType.IMMEDIATE
                        else -> null
                    }
                    if (selectedType == null) {
                        if (manual) _state.update { it.copy(phase = AppUpdatePhase.UpToDate) }
                        return@addOnSuccessListener
                    }
                    pendingInfo = info
                    pendingUpdateType = selectedType
                    val versionKey = "play:${info.availableVersionCode()}"
                    val dismissed = AppUpdatePolicy.isVersionDismissed(
                        versionKey = versionKey,
                        dismissedKey = prefs.dismissedVersionKey(),
                        dismissedAtMs = prefs.dismissedAtMs(),
                        nowMs = System.currentTimeMillis(),
                    )
                    _state.update {
                        it.copy(
                            phase = AppUpdatePhase.Available,
                            latestVersionCode = info.availableVersionCode().toLong(),
                            errorMessage = null,
                            showPromptDialog = false,
                        )
                    }
                    if (manual || !dismissed) {
                        launchPlayFlow(info, selectedType)
                    }
                } else {
                    pendingInfo = null
                    if (manual) {
                        _state.update {
                            it.copy(
                                phase = AppUpdatePhase.UpToDate,
                                latestVersionCode = null,
                                errorMessage = null,
                                showPromptDialog = false,
                            )
                        }
                    }
                }
            }
            .addOnFailureListener {
                if (manual) {
                    _state.update {
                        it.copy(
                            phase = AppUpdatePhase.Error,
                            errorMessage = context.getString(WorkbenchR.string.app_update_error_store_unavailable),
                            showPromptDialog = false,
                        )
                    }
                }
            }
    }

    override fun startUpdate(activity: ComponentActivity) {
        currentActivity = activity
        val info = pendingInfo ?: run {
            checkForUpdates(manual = true)
            return
        }
        launchPlayFlow(info, pendingUpdateType)
    }

    override fun completeUpdate() {
        _state.update { it.copy(phase = AppUpdatePhase.Installing, showPromptDialog = false) }
        appUpdateManager.completeUpdate()
    }

    override fun dismissPrompt() {
        val info = pendingInfo
        if (info != null) {
            prefs.dismissVersion("play:${info.availableVersionCode()}", System.currentTimeMillis())
        }
        _state.update { it.copy(showPromptDialog = false) }
    }

    override fun onResume(activity: ComponentActivity) {
        currentActivity = activity
        appUpdateManager.appUpdateInfo.addOnSuccessListener { info ->
            if (info.installStatus() == InstallStatus.DOWNLOADED) {
                pendingInfo = info
                _state.update {
                    it.copy(
                        phase = AppUpdatePhase.Downloaded,
                        latestVersionCode = info.availableVersionCode().toLong(),
                        downloadProgress = 100,
                        showPromptDialog = true,
                    )
                }
            } else if (info.updateAvailability() == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS) {
                pendingInfo = info
                pendingUpdateType = AppUpdateType.IMMEDIATE
                launchPlayFlow(info, AppUpdateType.IMMEDIATE)
            }
        }
    }

    override fun onActivityResult(activity: ComponentActivity, resultCode: Int) {
        if (resultCode != Activity.RESULT_OK) {
            val info = pendingInfo
            if (info != null) {
                prefs.dismissVersion("play:${info.availableVersionCode()}", System.currentTimeMillis())
            }
        }
    }

    override fun onUnknownSourcesResult(activity: ComponentActivity) = Unit

    override fun destroy() {
        appUpdateManager.unregisterListener(installListener)
    }

    private fun launchPlayFlow(info: AppUpdateInfo, updateType: Int) {
        runCatching {
            val options = AppUpdateOptions.newBuilder(updateType).build()
            appUpdateManager.startUpdateFlowForResult(info, playUpdateLauncher, options)
        }.onFailure {
            _state.update {
                it.copy(
                    phase = AppUpdatePhase.Error,
                    errorMessage = context.getString(WorkbenchR.string.app_update_error_store_unavailable),
                    showPromptDialog = false,
                )
            }
        }
    }
}
