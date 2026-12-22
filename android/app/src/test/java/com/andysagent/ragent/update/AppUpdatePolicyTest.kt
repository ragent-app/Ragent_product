package com.andysagent.ragent.update

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AppUpdatePolicyTest {
    private val validSha = "6c68c1973dc9682bf946218f87776276ce65de371349270349b3424c0482076b"
    private val validUrl = "https://github.com/ragent-app/Ragent_product/releases/download/v0.2.5/Ragent-0.2.5-android8plus-universal.apk"

    @Test
    fun semverParsingAndComparison() {
        assertEquals(listOf(0, 2, 5, 0), AppUpdatePolicy.parseSemVer("v0.2.5"))
        assertEquals(listOf(1, 2, 3, 4), AppUpdatePolicy.parseSemVer("1.2.3.4"))
        assertNull(AppUpdatePolicy.parseSemVer("0.2.5-beta"))
        assertTrue(
            AppUpdatePolicy.compareSemVer(
                AppUpdatePolicy.parseSemVer("v0.2.5")!!,
                AppUpdatePolicy.parseSemVer("0.2.4")!!,
            ) > 0,
        )
    }

    @Test
    fun urlAndRedirectAllowlistValidation() {
        assertTrue(AppUpdatePolicy.isAllowedGithubDownloadUrl(validUrl))
        assertFalse(AppUpdatePolicy.isAllowedGithubDownloadUrl("http://github.com/ragent-app/Ragent_product/releases/download/v0.2.5/Ragent-0.2.5-android8plus-universal.apk"))
        assertFalse(AppUpdatePolicy.isAllowedGithubDownloadUrl("$validUrl?redirect=evil"))
        assertFalse(AppUpdatePolicy.isAllowedGithubDownloadUrl("https://evil.example/ragent-app/Ragent_product/releases/download/v0.2.5/Ragent-0.2.5-android8plus-universal.apk"))
        assertTrue(AppUpdatePolicy.isAllowedRedirectHost("release-assets.githubusercontent.com"))
        assertFalse(AppUpdatePolicy.isAllowedRedirectHost("evil.example"))
    }

    @Test
    fun selectsNewestStableApkAndExtractsDigestOrMarker() {
        val json = """
            [
              {"tag_name":"v0.9.0","draft":true,"assets":[{"name":"Ragent-0.9.0-android8plus-universal.apk","browser_download_url":"https://github.com/ragent-app/Ragent_product/releases/download/v0.9.0/Ragent-0.9.0-android8plus-universal.apk","digest":"sha256:$validSha"}]},
              {"tag_name":"v0.8.0","prerelease":true,"assets":[{"name":"Ragent-0.8.0-android8plus-universal.apk","browser_download_url":"https://github.com/ragent-app/Ragent_product/releases/download/v0.8.0/Ragent-0.8.0-android8plus-universal.apk","digest":"sha256:$validSha"}]},
              {"tag_name":"v0.2.5","body":"notes","assets":[{"name":"Ragent-0.2.5-android8plus-universal.apk","browser_download_url":"$validUrl","size":32708847,"digest":"sha256:$validSha"}]}
            ]
        """.trimIndent()
        val found = AppUpdatePolicy.parseLatestGithubApkRelease(json, "0.2.4", 243L)
        assertNotNull(found)
        assertEquals("v0.2.5", found.tagName)
        assertEquals(validSha, found.sha256)
        assertEquals(32708847L, found.sizeBytes)

        val fallbackJson = """
            [
              {"tag_name":"v0.2.5","body":"<!-- ragent-asset-build:Ragent-0.2.5-android8plus-universal.apk:1.0.96:2cefef1413626add22d6f596158210af39819638:sha256:$validSha -->","assets":[{"name":"Ragent-0.2.5-android8plus-universal.apk","browser_download_url":"$validUrl"}]}
            ]
        """.trimIndent()
        val fallback = AppUpdatePolicy.parseLatestGithubApkRelease(fallbackJson, "0.2.4", 243L)
        assertNotNull(fallback)
        assertEquals(validSha, fallback.sha256)
    }

    @Test
    fun rejectsMissingOrMismatchedSha256() {
        val noDigest = """
            [{"tag_name":"v0.2.5","body":"","assets":[{"name":"Ragent-0.2.5-android8plus-universal.apk","browser_download_url":"$validUrl"}]}]
        """.trimIndent()
        assertNull(AppUpdatePolicy.parseLatestGithubApkRelease(noDigest, "0.2.4", 243L))

        val badSha = "0".repeat(64)
        val mismatch = """
            [{"tag_name":"v0.2.5","body":"<!-- ragent-asset-build:Ragent-0.2.5-android8plus-universal.apk:1.0.96:2cefef1413626add22d6f596158210af39819638:sha256:$badSha -->","assets":[{"name":"Ragent-0.2.5-android8plus-universal.apk","browser_download_url":"$validUrl","digest":"sha256:$validSha"}]}]
        """.trimIndent()
        assertNull(AppUpdatePolicy.parseLatestGithubApkRelease(mismatch, "0.2.4", 243L))
    }

    @Test
    fun supportsSameVersionNameWithHigherVersionCode() {
        val json = """
            [{"tag_name":"v0.2.5","body":"<!-- ragent-android-version-code:245 -->","assets":[{"name":"Ragent-0.2.5-android8plus-universal.apk","browser_download_url":"$validUrl","digest":"sha256:$validSha"}]}]
        """.trimIndent()
        assertNotNull(AppUpdatePolicy.parseLatestGithubApkRelease(json, "0.2.5", 244L))
        assertNull(AppUpdatePolicy.parseLatestGithubApkRelease(json, "0.2.5", 245L))
    }

    @Test
    fun cooldownDismissAndPlayPriorityRules() {
        val now = 1_000_000_000L
        assertTrue(AppUpdatePolicy.shouldAutoCheck(now, 0L))
        assertFalse(AppUpdatePolicy.shouldAutoCheck(now, now - 3_600_000L))
        assertTrue(AppUpdatePolicy.shouldAutoCheck(now, now - 6L * 3_600_000L))

        assertTrue(AppUpdatePolicy.isVersionDismissed("v0.2.5:abc", "v0.2.5:abc", now - 10_000L, now))
        assertFalse(AppUpdatePolicy.isVersionDismissed("v0.2.6:def", "v0.2.5:abc", now - 10_000L, now))
        assertFalse(AppUpdatePolicy.isVersionDismissed("v0.2.5:abc", "v0.2.5:abc", now - 25L * 3_600_000L, now))

        assertFalse(AppUpdatePolicy.shouldUseImmediatePlayUpdate(3, true))
        assertTrue(AppUpdatePolicy.shouldUseImmediatePlayUpdate(4, true))
        assertFalse(AppUpdatePolicy.shouldUseImmediatePlayUpdate(5, false))
    }
}
