package com.andysagent.ragent.core.agentui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.LinkAnnotation
import com.andysagent.ragent.core.designsystem.RagentonversationTypography
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class WebLinkPresentationTest {

    @Test
    fun `resolveSiteIconKey maps known developer and local hosts`() {
        assertEquals("site-github", resolveSiteIconKey("www.github.com"))
        assertEquals("site-github", resolveSiteIconKey("gist.github.com"))
        assertEquals("site-package", resolveSiteIconKey("www.npmjs.com"))
        assertEquals("site-cloud", resolveSiteIconKey("developers.cloudflare.com"))
        assertEquals("site-video", resolveSiteIconKey("youtu.be"))
        assertEquals("site-doc", resolveSiteIconKey("arxiv.org"))
        assertEquals("site-social", resolveSiteIconKey("x.com"))
        assertEquals("terminal", resolveSiteIconKey("localhost"))
        assertEquals("terminal", resolveSiteIconKey("192.168.1.50"))
        assertEquals("globe", resolveSiteIconKey("news.example-portal.dev"))
    }

    @Test
    fun `extractStandaloneWebUrl detects single bare url paragraphs only`() {
        assertEquals(
            "https://github.com/ragent-app/Ragent_product/issues/42",
            extractStandaloneWebUrl("  https://github.com/ragent-app/Ragent_product/issues/42  "),
        )
        assertEquals(
            "https://docs.ragent.dev/guide",
            extractStandaloneWebUrl("<https://docs.ragent.dev/guide>"),
        )
        assertNull(extractStandaloneWebUrl("See https://github.com/ragent-app/Ragent_product for details"))
        assertNull(extractStandaloneWebUrl("https://host.test/api/assets/fasset_0123456789abcdef01234567/download"))
    }

    @Test
    fun `isPreviewablePublicWebUrl blocks private, non-https, and sensitive query urls`() {
        assertTrue(isPreviewablePublicWebUrl("https://github.com/ragent-app/Ragent_product"))
        assertFalse(isPreviewablePublicWebUrl("http://github.com/ragent-app/Ragent_product"))
        assertFalse(isPreviewablePublicWebUrl("https://localhost:8080/healthz"))
        assertFalse(isPreviewablePublicWebUrl("https://192.168.1.1/login"))
        assertFalse(isPreviewablePublicWebUrl("https://10.0.0.2/internal"))
        assertFalse(isPreviewablePublicWebUrl("https://169.254.169.254/latest/meta-data"))
        assertFalse(isPreviewablePublicWebUrl("https://user:pass@portal.dev/docs"))
        assertFalse(isPreviewablePublicWebUrl("https://portal.dev/auth?token=secret"))
        assertFalse(isPreviewablePublicWebUrl("https://example.com/test"))
    }

    @Test
    fun `enhanceBareWebLinksInAnnotated formats bare urls without altering named markdown links`() {
        val raw = buildAgentInlineMarkdown(
            text = "See [Design Doc](https://docs.ragent.dev/spec) and https://github.com/ragent-app/Ragent_product/issues/42",
            style = RagentonversationTypography.Body,
            linkColor = Color.Blue,
            codeBackground = Color.LightGray,
            codeTextColor = Color.Black,
        )
        val enhanced = enhanceBareWebLinksInAnnotated(
            annotated = raw,
            linkColor = Color.Blue,
            linkMetadata = mapOf(
                "https://github.com/ragent-app/Ragent_product/issues/42" to WebLinkMeta(
                    url = "https://github.com/ragent-app/Ragent_product/issues/42",
                    title = "Fix link color",
                    domain = "github.com",
                    iconKey = "site-github",
                ),
            ),
        )
        assertTrue(enhanced.text.contains("Design Doc"))
        assertTrue(enhanced.text.contains("Fix link color · github.com"))
        val urls = enhanced.getLinkAnnotations(0, enhanced.length)
            .mapNotNull { (it.item as? LinkAnnotation.Url)?.url }
        assertEquals(
            listOf(
                "https://docs.ragent.dev/spec",
                "https://github.com/ragent-app/Ragent_product/issues/42",
            ),
            urls,
        )
    }
}
