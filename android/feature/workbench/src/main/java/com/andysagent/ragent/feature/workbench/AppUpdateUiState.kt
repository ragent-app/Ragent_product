package com.andysagent.ragent.feature.workbench

enum class AppUpdatePhase {
    Idle,
    Checking,
    UpToDate,
    Available,
    Downloading,
    Downloaded,
    Installing,
    Error,
}

data class AppUpdateUiState(
    val channelLabel: String = "",
    val phase: AppUpdatePhase = AppUpdatePhase.Idle,
    val latestVersion: String? = null,
    val latestVersionCode: Long? = null,
    val downloadProgress: Int? = null,
    val errorMessage: String? = null,
    val showPromptDialog: Boolean = false,
    val isPlayChannel: Boolean = false,
)
