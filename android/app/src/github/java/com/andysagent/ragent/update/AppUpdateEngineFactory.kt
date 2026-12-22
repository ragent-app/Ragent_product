package com.andysagent.ragent.update

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.core.content.FileProvider
import com.andysagent.ragent.BuildConfig
import com.andysagent.ragent.feature.workbench.AppUpdatePhase
import com.andysagent.ragent.feature.workbench.AppUpdateUiState
import com.andysagent.ragent.feature.workbench.R as WorkbenchR
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

object AppUpdateEngineFactory {
    fun create(
        context: Context,
        scope: CoroutineScope,
        @Suppress("UNUSED_PARAMETER") playUpdateLauncher: ActivityResultLauncher<IntentSenderRequest>,
        unknownSourcesLauncher: ActivityResultLauncher<Intent>,
    ): AppUpdateEngine = GithubAppUpdateEngine(
        context = context.applicationContext,
        scope = scope,
        unknownSourcesLauncher = unknownSourcesLauncher,
    )
}

private class GithubAppUpdateEngine(
    private val context: Context,
    private val scope: CoroutineScope,
    private val unknownSourcesLauncher: ActivityResultLauncher<Intent>,
) : AppUpdateEngine {
    private val prefs = AppUpdatePreferences(context)
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private val _state = MutableStateFlow(
        AppUpdateUiState(
            channelLabel = "GitHub",
            isPlayChannel = false,
        ),
    )
    override val state: StateFlow<AppUpdateUiState> = _state.asStateFlow()

    @Volatile private var pendingRelease: GithubApkRelease? = null
    @Volatile private var pendingApkFile: File? = null
    @Volatile private var awaitingUnknownSources: Boolean = false
    @Volatile private var downloadInFlight: Boolean = false
    @Volatile private var checkInFlight: Boolean = false

    init {
        scope.launch(Dispatchers.IO) { cleanupStaleDownloads() }
    }

    override fun checkForUpdates(manual: Boolean) {
        if (!manual && BuildConfig.DEBUG) return
        if (downloadInFlight || checkInFlight) return
        val now = System.currentTimeMillis()
        if (!manual && !AppUpdatePolicy.shouldAutoCheck(now, prefs.lastCheckAtMs())) return
        checkInFlight = true
        if (manual) {
            _state.update { it.copy(phase = AppUpdatePhase.Checking, errorMessage = null) }
        }
        scope.launch {
            try {
                val release = withContext(Dispatchers.IO) { fetchLatestRelease() }
                prefs.recordCheck(System.currentTimeMillis())
                if (release == null) {
                    if (manual) {
                        _state.update {
                            it.copy(
                                phase = AppUpdatePhase.UpToDate,
                                latestVersion = null,
                                latestVersionCode = null,
                                errorMessage = null,
                                showPromptDialog = false,
                            )
                        }
                    }
                    return@launch
                }
                pendingRelease = release
                val key = release.tagName + ":" + release.sha256.take(12)
                val dismissed = AppUpdatePolicy.isVersionDismissed(
                    versionKey = key,
                    dismissedKey = prefs.dismissedVersionKey(),
                    dismissedAtMs = prefs.dismissedAtMs(),
                    nowMs = System.currentTimeMillis(),
                )
                _state.update {
                    it.copy(
                        phase = AppUpdatePhase.Available,
                        latestVersion = release.tagName,
                        latestVersionCode = release.versionCode,
                        errorMessage = null,
                        showPromptDialog = !manual && !dismissed,
                    )
                }
            } catch (error: Exception) {
                if (manual) {
                    _state.update {
                        it.copy(
                            phase = AppUpdatePhase.Error,
                            errorMessage = error.message,
                            showPromptDialog = false,
                        )
                    }
                }
            } finally {
                checkInFlight = false
            }
        }
    }

    override fun startUpdate(activity: ComponentActivity) {
        val release = pendingRelease ?: return
        if (downloadInFlight) return
        downloadInFlight = true
        _state.update {
            it.copy(
                phase = AppUpdatePhase.Downloading,
                downloadProgress = 0,
                errorMessage = null,
                showPromptDialog = false,
            )
        }
        scope.launch {
            try {
                val apkFile = withContext(Dispatchers.IO) {
                    val file = downloadAndVerifyApk(release)
                    verifyArchiveIdentityAndSigner(file)
                    file
                }
                pendingApkFile = apkFile
                _state.update { it.copy(phase = AppUpdatePhase.Downloaded, downloadProgress = 100) }
                launchInstallerOrRequestPermission()
            } catch (error: Exception) {
                _state.update {
                    it.copy(
                        phase = AppUpdatePhase.Error,
                        downloadProgress = null,
                        errorMessage = error.message,
                        showPromptDialog = false,
                    )
                }
            } finally {
                downloadInFlight = false
            }
        }
    }

    override fun completeUpdate() {
        val file = pendingApkFile ?: return
        if (!file.isFile) return
        launchInstallerOrRequestPermission()
    }

    override fun dismissPrompt() {
        val release = pendingRelease
        if (release != null) {
            val key = release.tagName + ":" + release.sha256.take(12)
            prefs.dismissVersion(key, System.currentTimeMillis())
        }
        _state.update { it.copy(showPromptDialog = false) }
    }

    override fun onResume(activity: ComponentActivity) {
        // Nothing required on resume for GitHub channel; permission result is handled via launcher.
    }

    override fun onActivityResult(activity: ComponentActivity, resultCode: Int) = Unit

    override fun onUnknownSourcesResult(activity: ComponentActivity) {
        if (!awaitingUnknownSources) return
        awaitingUnknownSources = false
        val apk = pendingApkFile ?: return
        if (context.packageManager.canRequestPackageInstalls() && apk.isFile) {
            launchPackageInstaller(apk)
        } else {
            _state.update {
                it.copy(
                    phase = AppUpdatePhase.Error,
                    errorMessage = context.getString(WorkbenchR.string.app_update_error_permission_needed),
                )
            }
        }
    }

    override fun destroy() = Unit

    private fun fetchLatestRelease(): GithubApkRelease? {
        val req = Request.Builder()
            .url(AppUpdatePolicy.RELEASES_API_URL)
            .header("Accept", "application/vnd.github+json")
            .build()
        httpClient.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) error("HTTP ${resp.code}")
            val body = resp.body?.string().orEmpty()
            return AppUpdatePolicy.parseLatestGithubApkRelease(
                releasesJson = body,
                currentVersionName = BuildConfig.VERSION_NAME,
                currentVersionCode = BuildConfig.VERSION_CODE.toLong(),
            )
        }
    }

    private fun downloadAndVerifyApk(release: GithubApkRelease): File {
        val updatesRoot = File(context.cacheDir, "updates")
        val targetDir = File(updatesRoot, release.sha256)
        if (!targetDir.exists() && !targetDir.mkdirs()) error("Unable to create update directory")
        val targetFile = File(targetDir, "ragent-update.apk")
        if (targetFile.isFile && sha256Hex(targetFile) == release.sha256) {
            return targetFile
        }
        val stagingFile = File(targetDir, "ragent-update.apk.part")
        if (stagingFile.exists()) stagingFile.delete()

        var url = release.downloadUrl
        var redirects = 0
        while (true) {
            val uri = URI(url)
            if (uri.scheme?.lowercase() != "https" ||
                !AppUpdatePolicy.isAllowedRedirectHost(uri.host) ||
                uri.port != -1 ||
                uri.userInfo != null
            ) {
                error("Unsafe update redirect")
            }
            val request = Request.Builder().url(url).build()
            val response = httpClient.newCall(request).execute()
            if (response.code in listOf(301, 302, 303, 307, 308)) {
                val location = response.header("Location")
                response.close()
                if (redirects >= 5 || location.isNullOrBlank()) error("Too many redirects")
                url = uri.resolve(location).toString()
                redirects++
                continue
            }
            response.use { resp ->
                if (!resp.isSuccessful) error("Download failed (HTTP ${resp.code})")
                val body = resp.body ?: error("Empty download response")
                val expectedTotal = release.sizeBytes ?: body.contentLength().takeIf { it > 0L }
                val digest = MessageDigest.getInstance("SHA-256")
                var bytesRead = 0L
                var lastReport = 0L
                body.byteStream().use { input ->
                    FileOutputStream(stagingFile).use { output ->
                        val buffer = ByteArray(16 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read <= 0) break
                            bytesRead += read
                            if (bytesRead > AppUpdatePolicy.MAX_APK_BYTES) {
                                stagingFile.delete()
                                error("Update APK exceeds size limit")
                            }
                            digest.update(buffer, 0, read)
                            output.write(buffer, 0, read)
                            val now = System.currentTimeMillis()
                            if (now - lastReport >= 200L) {
                                val pct = expectedTotal?.let { ((bytesRead * 100L) / it).toInt().coerceIn(0, 99) }
                                _state.update { it.copy(phase = AppUpdatePhase.Downloading, downloadProgress = pct) }
                                lastReport = now
                            }
                        }
                    }
                }
                val actualSha = digest.digest().joinToString("") { "%02x".format(it) }
                if (actualSha != release.sha256) {
                    stagingFile.delete()
                    error("SHA-256 mismatch")
                }
            }
            break
        }
        if (targetFile.exists()) targetFile.delete()
        if (!stagingFile.renameTo(targetFile)) {
            stagingFile.delete()
            error("Unable to finalize downloaded APK")
        }
        return targetFile
    }

    private fun verifyArchiveIdentityAndSigner(apkFile: File) {
        val pm = context.packageManager
        val archiveInfo = getArchiveInfo(pm, apkFile.absolutePath) ?: error("Invalid APK archive")
        if (archiveInfo.packageName != context.packageName) error("Package ID mismatch")
        val archiveVersionCode = versionCodeOf(archiveInfo)
        val currentVersionCode = BuildConfig.VERSION_CODE.toLong()
        if (archiveVersionCode <= currentVersionCode) error("APK versionCode is not newer")
        val currentSigners = currentSigningCertSha256s(pm)
        val archiveSigners = archiveSigningCertSha256s(archiveInfo)
        if (currentSigners.isEmpty() || archiveSigners.isEmpty() || archiveSigners.none { it in currentSigners }) {
            error("APK signing certificate mismatch")
        }
    }

    private fun launchInstallerOrRequestPermission() {
        val apkFile = pendingApkFile ?: return
        if (!context.packageManager.canRequestPackageInstalls()) {
            awaitingUnknownSources = true
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}"),
            )
            unknownSourcesLauncher.launch(intent)
            return
        }
        launchPackageInstaller(apkFile)
    }

    private fun launchPackageInstaller(apkFile: File) {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", apkFile)
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        _state.update { it.copy(phase = AppUpdatePhase.Installing) }
        context.startActivity(installIntent)
    }

    private fun cleanupStaleDownloads() {
        runCatching {
            val updatesRoot = File(context.cacheDir, "updates")
            if (!updatesRoot.isDirectory) return
            val pm = context.packageManager
            val currentVersionCode = BuildConfig.VERSION_CODE.toLong()
            updatesRoot.listFiles()?.forEach { dir ->
                if (!dir.isDirectory) return@forEach
                val apk = File(dir, "ragent-update.apk")
                if (!apk.isFile) {
                    dir.deleteRecursively()
                    return@forEach
                }
                val info = getArchiveInfo(pm, apk.absolutePath)
                if (info == null || versionCodeOf(info) <= currentVersionCode) {
                    dir.deleteRecursively()
                }
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun getArchiveInfo(pm: PackageManager, path: String): PackageInfo? {
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            PackageManager.GET_SIGNATURES
        }
        return pm.getPackageArchiveInfo(path, flags)
    }

    @Suppress("DEPRECATION")
    private fun currentSigningCertSha256s(pm: PackageManager): Set<String> {
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            PackageManager.GET_SIGNATURES
        }
        val info = pm.getPackageInfo(context.packageName, flags)
        return archiveSigningCertSha256s(info)
    }

    @Suppress("DEPRECATION")
    private fun archiveSigningCertSha256s(info: PackageInfo): Set<String> {
        val sigs = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.signingInfo?.apkContentsSigners
        } else {
            info.signatures
        } ?: return emptySet()
        return sigs.map { sig ->
            MessageDigest.getInstance("SHA-256").digest(sig.toByteArray())
                .joinToString("") { "%02x".format(it) }
        }.toSet()
    }

    @Suppress("DEPRECATION")
    private fun versionCodeOf(info: PackageInfo): Long {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()
    }

    private fun sha256Hex(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(16 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                digest.update(buf, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }
}
