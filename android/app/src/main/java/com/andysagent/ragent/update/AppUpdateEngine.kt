package com.andysagent.ragent.update

import androidx.activity.ComponentActivity
import com.andysagent.ragent.feature.workbench.AppUpdateUiState
import kotlinx.coroutines.flow.StateFlow

interface AppUpdateEngine {
    val state: StateFlow<AppUpdateUiState>
    fun checkForUpdates(manual: Boolean)
    fun startUpdate(activity: ComponentActivity)
    fun completeUpdate()
    fun dismissPrompt()
    fun onResume(activity: ComponentActivity)
    fun onActivityResult(activity: ComponentActivity, resultCode: Int)
    fun onUnknownSourcesResult(activity: ComponentActivity)
    fun destroy()
}
