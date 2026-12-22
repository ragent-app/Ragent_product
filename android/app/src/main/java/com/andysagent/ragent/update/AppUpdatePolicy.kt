package com.andysagent.ragent.update

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.net.URI

data class GithubApkRelease(
    val tagName: String,
    val versionName: String,
    val versionCode: Long?,
    val downloadUrl: String,
    val sha256: String,
    val sizeBytes: Long?,
)

private data class ParsedGithubAsset(
    val name: String,
    val browserDownloadUrl: String,
    val size: Long?,
    val digest: String?,
)

object AppUpdatePolicy {
    const val AUTO_CHECK_COOLDOWN_MS = 6L * 60L * 60L * 1000L
    const val DISMISSED_TTL_MS = 24L * 60L * 60L * 1000L
    const val MAX_APK_BYTES = 200L * 1024L * 1024L
    const val PLAY_IMMEDIATE_MIN_PRIORITY = 4

    const val RELEASES_API_URL = "https://api.github.com/repos/ragent-app/Ragent_product/releases?per_page=30"
    private const val DOWNLOAD_PREFIX = "/ragent-app/Ragent_product/releases/download/"

    private val semverRegex = Regex("^v?(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:\\.(0|[1-9]\\d*))?$")
    private val apkAssetRegex = Regex("^Ragent-[0-9]+(?:\\.[0-9]+){2,3}-android8plus-universal\\.apk$", RegexOption.IGNORE_CASE)
    private val sha256DigestRegex = Regex("^sha256:([a-fA-F0-9]{64})$")
    private val assetBuildMarkerRegex = Regex("<!--\\s*ragent-asset-build:([A-Za-z0-9._-]+):\\d+\\.\\d+\\.\\d+:(?:[a-f0-9]{40}|[a-f0-9]{64}):sha256:([a-f0-9]{64})\\s*-->")
    private val androidVersionCodeMarkerRegex = Regex("<!--\\s*ragent-android-version-code:([1-9]\\d*)\\s*-->")

    private val allowedRedirectHosts = setOf(
        "github.com",
        "release-assets.githubusercontent.com",
        "objects.githubusercontent.com",
        "github-releases.githubusercontent.com",
    )

    fun parseSemVer(raw: String): List<Int>? {
        val match = semverRegex.matchEntire(raw.trim()) ?: return null
        val parts = (1..4).map { idx ->
            val part = match.groupValues[idx]
            if (part.isEmpty()) 0 else part.toIntOrNull() ?: return null
        }
        return parts
    }

    fun compareSemVer(a: List<Int>, b: List<Int>): Int {
        for (i in 0 until 4) {
            val av = a.getOrElse(i) { 0 }
            val bv = b.getOrElse(i) { 0 }
            if (av != bv) return av.compareTo(bv)
        }
        return 0
    }

    fun isAllowedGithubDownloadUrl(url: String): Boolean {
        return runCatching {
            val uri = URI(url)
            if (uri.scheme?.lowercase() != "https") return false
            if (uri.host?.lowercase() != "github.com") return false
            if (uri.port != -1 || uri.userInfo != null || uri.query != null || uri.fragment != null) return false
            val path = uri.rawPath ?: return false
            if (!path.startsWith(DOWNLOAD_PREFIX)) return false
            val suffix = path.removePrefix(DOWNLOAD_PREFIX).split("/")
            suffix.size == 2 && suffix[0].isNotEmpty() && suffix[1].isNotEmpty()
        }.getOrDefault(false)
    }

    fun isAllowedRedirectHost(host: String?): Boolean {
        return host?.lowercase() in allowedRedirectHosts
    }

    fun parseLatestGithubApkRelease(
        releasesJson: String,
        currentVersionName: String,
        currentVersionCode: Long,
    ): GithubApkRelease? {
        val currentSemVer = parseSemVer(currentVersionName) ?: return null
        val releases = runCatching {
            Json.parseToJsonElement(releasesJson) as? JsonArray
        }.getOrNull() ?: return null

        var best: Pair<List<Int>, GithubApkRelease>? = null
        for (element in releases) {
            val obj = element as? JsonObject ?: continue
            val draft = obj["draft"]?.jsonPrimitive?.booleanOrNull ?: false
            val prerelease = obj["prerelease"]?.jsonPrimitive?.booleanOrNull ?: false
            if (draft || prerelease) continue
            val tagName = obj["tag_name"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val tagSemVer = parseSemVer(tagName) ?: continue
            val body = obj["body"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val assetsArray = obj["assets"] as? JsonArray ?: continue
            val apkAsset = assetsArray.firstNotNullOfOrNull { assetEl ->
                val aObj = assetEl as? JsonObject ?: return@firstNotNullOfOrNull null
                val name = aObj["name"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val downloadUrl = aObj["browser_download_url"]?.jsonPrimitive?.contentOrNull.orEmpty()
                if (!apkAssetRegex.matches(name) || !isAllowedGithubDownloadUrl(downloadUrl)) {
                    return@firstNotNullOfOrNull null
                }
                ParsedGithubAsset(
                    name = name,
                    browserDownloadUrl = downloadUrl,
                    size = aObj["size"]?.jsonPrimitive?.longOrNull,
                    digest = aObj["digest"]?.jsonPrimitive?.contentOrNull,
                )
            } ?: continue
            val sha256 = resolveExpectedSha256(body, apkAsset) ?: continue
            val versionCode = androidVersionCodeMarkerRegex.find(body)
                ?.groupValues?.getOrNull(1)?.toLongOrNull()
            val candidate = GithubApkRelease(
                tagName = tagName,
                versionName = tagName.trim().removePrefix("v").removePrefix("V"),
                versionCode = versionCode,
                downloadUrl = apkAsset.browserDownloadUrl,
                sha256 = sha256,
                sizeBytes = apkAsset.size?.takeIf { it in 1..MAX_APK_BYTES },
            )
            if (best == null) {
                best = tagSemVer to candidate
            } else {
                val cmp = compareSemVer(tagSemVer, best.first)
                if (cmp > 0 || (cmp == 0 && (candidate.versionCode ?: -1L) > (best.second.versionCode ?: -1L))) {
                    best = tagSemVer to candidate
                }
            }
        }

        val (latestSemVer, latestRelease) = best ?: return null
        val versionOrder = compareSemVer(latestSemVer, currentSemVer)
        val isNewer = versionOrder > 0 || (
            versionOrder == 0 &&
                latestRelease.versionCode != null &&
                latestRelease.versionCode > currentVersionCode
            )
        return if (isNewer) latestRelease else null
    }

    private fun resolveExpectedSha256(body: String, asset: ParsedGithubAsset): String? {
        val digestMatch = asset.digest?.let { sha256DigestRegex.matchEntire(it.trim()) }
            ?.groupValues?.getOrNull(1)?.lowercase()
        val markerMatches = assetBuildMarkerRegex.findAll(body)
            .filter { it.groupValues[1] == asset.name }
            .map { it.groupValues[2].lowercase() }
            .toList()
        if (markerMatches.size > 1) return null
        val markerSha = markerMatches.singleOrNull()
        if (digestMatch != null && markerSha != null && digestMatch != markerSha) return null
        return digestMatch ?: markerSha
    }

    fun shouldAutoCheck(
        nowMs: Long,
        lastCheckAtMs: Long,
        cooldownMs: Long = AUTO_CHECK_COOLDOWN_MS,
    ): Boolean = lastCheckAtMs <= 0L || nowMs - lastCheckAtMs >= cooldownMs

    fun isVersionDismissed(
        versionKey: String,
        dismissedKey: String?,
        dismissedAtMs: Long,
        nowMs: Long,
        ttlMs: Long = DISMISSED_TTL_MS,
    ): Boolean = dismissedKey == versionKey && dismissedAtMs > 0L && nowMs - dismissedAtMs < ttlMs

    fun shouldUseImmediatePlayUpdate(
        updatePriority: Int,
        isImmediateAllowed: Boolean,
    ): Boolean = updatePriority >= PLAY_IMMEDIATE_MIN_PRIORITY && isImmediateAllowed
}
