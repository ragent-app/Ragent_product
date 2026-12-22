package com.andysagent.ragent.update

import android.content.Context

class AppUpdatePreferences(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("ragent_app_update", Context.MODE_PRIVATE)

    fun lastCheckAtMs(): Long = prefs.getLong(KEY_LAST_CHECK, 0L)

    fun recordCheck(nowMs: Long) {
        prefs.edit().putLong(KEY_LAST_CHECK, nowMs).apply()
    }

    fun dismissedVersionKey(): String? = prefs.getString(KEY_DISMISSED_KEY, null)

    fun dismissedAtMs(): Long = prefs.getLong(KEY_DISMISSED_AT, 0L)

    fun dismissVersion(versionKey: String, nowMs: Long) {
        prefs.edit()
            .putString(KEY_DISMISSED_KEY, versionKey)
            .putLong(KEY_DISMISSED_AT, nowMs)
            .apply()
    }

    private companion object {
        const val KEY_LAST_CHECK = "last_check_at_ms"
        const val KEY_DISMISSED_KEY = "dismissed_version_key"
        const val KEY_DISMISSED_AT = "dismissed_at_ms"
    }
}
