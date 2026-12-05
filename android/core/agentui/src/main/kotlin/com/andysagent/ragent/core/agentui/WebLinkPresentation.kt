package com.andysagent.ragent.core.agentui

import android.graphics.BitmapFactory
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.andysagent.ragent.core.designsystem.AgentoWebGlyph
import com.andysagent.ragent.core.designsystem.AgentoWebIcon
import com.andysagent.ragent.core.designsystem.LocalRagentColors
import com.andysagent.ragent.core.model.LinkMetadataItem
import java.net.URI
import java.util.Base64
import java.util.Locale

data class WebLinkMeta(
    val url: String,
    val title: String? = null,
    val siteName: String? = null,
    val domain: String = "",
    val iconKey: String = "globe",
    val iconDataUrl: String? = null,
    val origin: String? = null,
)

fun LinkMetadataItem.toWebLinkMeta(): WebLinkMeta = WebLinkMeta(
    url = url,
    title = title,
    siteName = siteName,
    domain = domain.ifBlank { normalizeWebHost(parseWebUri(url)?.host) },
    iconKey = iconKey.ifBlank { resolveSiteIconKey(domain.ifBlank { parseWebUri(url)?.host }) },
    origin = origin,
)

fun List<LinkMetadataItem>.toWebLinkMetaMap(): Map<String, WebLinkMeta> =
    mapNotNull { item -> item.url.takeIf { it.isNotBlank() }?.let { it to item.toWebLinkMeta() } }
        .toMap(LinkedHashMap())

private val STANDALONE_URL_REGEX = Regex("""^<?(https?://[^\s<>]+)>?$""", RegexOption.IGNORE_CASE)
private val TRAILING_URL_PUNCTUATION = setOf('.', ',', ';', ':', ')', ']', '}')
private val SENSITIVE_QUERY_KEYS = setOf(
    "token", "access_token", "auth", "key", "api_key", "apikey",
    "secret", "sig", "signature", "password", "passwd", "code", "ticket", "session",
)
private val RESERVED_TEST_DOMAINS = setOf("example.com", "example.org", "example.net")
private val PRIVATE_HOST_SUFFIXES = listOf(".local", ".internal", ".test", ".localhost", ".lan", ".home")
private val IPV4_REGEX = Regex("""^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$""")

internal const val LINK_INLINE_ICON_PREFIX = "ragent_site_icon:"

fun normalizeWebHost(rawHost: String?): String =
    rawHost.orEmpty().trim().lowercase(Locale.ROOT).removePrefix("www.")

fun resolveSiteIconKey(rawHost: String?): String {
    val host = normalizeWebHost(rawHost)
    if (host.isEmpty()) return "globe"
    if (host == "localhost" || isPrivateOrLoopbackHost(host)) return "terminal"
    return when {
        hostMatches(host, "github.com", "gist.github.com", "github.io", "gitlab.com", "bitbucket.org") -> "site-github"
        hostMatches(host, "npmjs.com", "pypi.org", "crates.io", "hub.docker.com", "pkg.go.dev", "mvnrepository.com", "pub.dev") -> "site-package"
        hostMatches(host, "cloudflare.com", "vercel.com", "netlify.com", "aws.amazon.com", "cloud.google.com", "azure.microsoft.com", "agentoncloud.com") -> "site-cloud"
        hostMatches(host, "youtube.com", "youtu.be", "bilibili.com", "vimeo.com") -> "site-video"
        hostMatches(
            host,
            "docs.google.com", "drive.google.com", "arxiv.org", "wikipedia.org",
            "notion.so", "notion.site", "developer.mozilla.org", "kotlinlang.org",
            "developer.android.com", "react.dev", "nodejs.org", "readthedocs.io",
        ) -> "site-doc"
        hostMatches(host, "x.com", "twitter.com", "reddit.com", "news.ycombinator.com", "discord.com", "slack.com") -> "site-social"
        else -> "globe"
    }
}

private fun hostMatches(host: String, vararg roots: String): Boolean =
    roots.any { root -> host == root || host.endsWith(".$root") }

private fun isPrivateOrLoopbackHost(host: String): Boolean {
    if (host == "localhost" || host == "::1" || host.startsWith("[::1]") || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) {
        return true
    }
    if (PRIVATE_HOST_SUFFIXES.any { host.endsWith(it) }) return true
    val match = IPV4_REGEX.matchEntire(host) ?: return false
    val octets = (1..4).map { match.groupValues[it].toIntOrNull() ?: return true }
    if (octets.any { it !in 0..255 }) return true
    val (a, b) = octets[0] to octets[1]
    return a == 10 || a == 127 || a == 0 ||
        (a == 169 && b == 254) ||
        (a == 172 && b in 16..31) ||
        (a == 192 && b == 168) ||
        (a == 100 && b in 64..127)
}

fun siteIconGlyph(iconKey: String?): AgentoWebGlyph = when (iconKey) {
    "site-github" -> AgentoWebGlyph.SiteGitHub
    "site-package" -> AgentoWebGlyph.SitePackage
    "site-cloud" -> AgentoWebGlyph.SiteCloud
    "site-video" -> AgentoWebGlyph.SiteVideo
    "site-doc" -> AgentoWebGlyph.SiteDoc
    "site-social" -> AgentoWebGlyph.SiteSocial
    "terminal" -> AgentoWebGlyph.Terminal
    else -> AgentoWebGlyph.Globe
}

fun parseWebUri(rawUrl: String): URI? {
    val parsed = runCatching { URI(rawUrl.trim()) }.getOrNull() ?: return null
    val scheme = parsed.scheme?.lowercase(Locale.ROOT) ?: return null
    if (scheme != "http" && scheme != "https") return null
    if (parsed.host.isNullOrBlank()) return null
    return parsed
}

fun formatBareWebUrlLabel(rawUrl: String): String {
    val parsed = parseWebUri(rawUrl) ?: return rawUrl
    val host = normalizeWebHost(parsed.host)
    val portSuffix = if (parsed.port > 0 && parsed.port != 80 && parsed.port != 443) ":${parsed.port}" else ""
    val hostLabel = "$host$portSuffix"
    val path = parsed.rawPath.orEmpty().trimEnd('/')
    val query = parsed.rawQuery?.takeIf { it.isNotBlank() }?.let { "?$it" }.orEmpty()
    val tail = "$path$query"
    if (tail.isEmpty() || tail == "/") return hostLabel
    val compactTail = if (tail.length <= 24) tail else {
        val lastSeg = path.substringAfterLast('/', "").takeIf { it.isNotBlank() }
        if (lastSeg != null && lastSeg.length <= 18) "/…/$lastSeg"
        else tail.take(21) + "…"
    }
    return "$hostLabel$compactTail"
}

fun extractStandaloneWebUrl(paragraphText: String): String? {
    val trimmed = paragraphText.trim()
    val match = STANDALONE_URL_REGEX.matchEntire(trimmed) ?: return null
    var candidate = match.groupValues[1]
    while (candidate.isNotEmpty() && candidate.last() in TRAILING_URL_PUNCTUATION && !candidate.endsWith("/")) {
        candidate = candidate.dropLast(1)
    }
    val parsed = parseWebUri(candidate) ?: return null
    if (parsed.rawPath.orEmpty().startsWith("/api/assets/")) return null
    return candidate
}

fun isPreviewablePublicWebUrl(rawUrl: String): Boolean {
    val parsed = parseWebUri(rawUrl) ?: return false
    if (!parsed.scheme.equals("https", ignoreCase = true)) return false
    if (!parsed.userInfo.isNullOrBlank()) return false
    val host = normalizeWebHost(parsed.host)
    if (host.isEmpty() || host in RESERVED_TEST_DOMAINS || isPrivateOrLoopbackHost(host)) return false
    if (!host.contains('.')) return false
    if (parsed.rawPath.orEmpty().startsWith("/api/assets/")) return false
    val query = parsed.rawQuery.orEmpty()
    if (query.isNotBlank()) {
        val keys = query.split('&').mapNotNull { it.substringBefore('=').lowercase(Locale.ROOT).takeIf(String::isNotBlank) }
        if (keys.any { it in SENSITIVE_QUERY_KEYS }) return false
    }
    return true
}

fun extractPreviewCandidateUrls(blocks: List<MarkdownBlock>, maxCount: Int = 3): List<String> {
    if (maxCount <= 0) return emptyList()
    val seen = linkedSetOf<String>()
    for (block in blocks) {
        if (block !is MarkdownBlock.Paragraph) continue
        val url = extractStandaloneWebUrl(block.text) ?: continue
        if (isPreviewablePublicWebUrl(url)) {
            seen += url
            if (seen.size >= maxCount) break
        }
    }
    return seen.toList()
}

private fun isBareUrlLabel(visibleText: String, url: String): Boolean {
    val cleanVisible = visibleText.trim().removeSuffix("/")
    val cleanUrl = url.trim().removeSuffix("/")
    return cleanVisible.equals(cleanUrl, ignoreCase = true)
}

/**
 * Enhances bare `http(s)://` links inside an already-parsed [AnnotatedString]
 * with compact site icons + shortened domain/path pills (or resolved titles)
 * without changing `buildAgentInlineMarkdown`'s contract for unit tests.
 */
fun enhanceBareWebLinksInAnnotated(
    annotated: AnnotatedString,
    linkColor: Color,
    linkMetadata: Map<String, WebLinkMeta> = emptyMap(),
): AnnotatedString {
    val linkRanges = annotated.getLinkAnnotations(0, annotated.length)
        .filter { range ->
            val url = (range.item as? LinkAnnotation.Url)?.url ?: return@filter false
            val parsed = parseWebUri(url) ?: return@filter false
            if (parsed.rawPath.orEmpty().startsWith("/api/assets/")) return@filter false
            val slice = annotated.text.substring(range.start, range.end)
            isBareUrlLabel(slice, url)
        }
    if (linkRanges.isEmpty()) return annotated

    val sorted = linkRanges.sortedBy { it.start }
    val pillStyles = TextLinkStyles(
        style = SpanStyle(
            color = linkColor,
            fontWeight = FontWeight.Medium,
            background = linkColor.copy(alpha = 0.11f),
            textDecoration = TextDecoration.None,
        ),
    )

    val builder = AnnotatedString.Builder()
    var cursor = 0
    for (range in sorted) {
        if (range.start < cursor) continue
        if (range.start > cursor) {
            builder.append(annotated.subSequence(cursor, range.start))
        }
        val urlLink = range.item as LinkAnnotation.Url
        val url = urlLink.url
        val meta = linkMetadata[url]
        val host = normalizeWebHost(parseWebUri(url)?.host)
        val iconKey = meta?.iconKey?.takeIf { it.isNotBlank() } ?: resolveSiteIconKey(host)
        val label = meta?.title?.takeIf { it.isNotBlank() }
            ?.let { title ->
                val clipped = if (title.length > 36) title.take(35) + "…" else title
                val domain = meta.domain.ifBlank { host }
                if (domain.isNotBlank()) "$clipped · $domain" else clipped
            }
            ?: formatBareWebUrlLabel(url)

        builder.withLink(
            LinkAnnotation.Url(
                url = url,
                styles = pillStyles,
                linkInteractionListener = urlLink.linkInteractionListener,
            ),
        ) {
            appendInlineContent("$LINK_INLINE_ICON_PREFIX$iconKey")
            append(" ")
            append(label)
        }
        cursor = range.end
    }
    if (cursor < annotated.length) {
        builder.append(annotated.subSequence(cursor, annotated.length))
    }
    return builder.toAnnotatedString()
}

@Composable
fun rememberSiteInlineContent(linkColor: Color): Map<String, InlineTextContent> {
    val keys = remember {
        listOf("site-github", "site-package", "site-cloud", "site-video", "site-doc", "site-social", "terminal", "globe")
    }
    return remember(linkColor) {
        keys.associate { key ->
            "$LINK_INLINE_ICON_PREFIX$key" to InlineTextContent(
                placeholder = Placeholder(
                    width = 14.sp,
                    height = 14.sp,
                    placeholderVerticalAlign = PlaceholderVerticalAlign.TextCenter,
                ),
            ) {
                Box(
                    modifier = Modifier.fillMaxSize(),
                    contentAlignment = Alignment.Center,
                ) {
                    AgentoWebIcon(
                        glyph = siteIconGlyph(key),
                        contentDescription = null,
                        tint = linkColor,
                        modifier = Modifier.size(13.dp),
                    )
                }
            }
        }
    }
}

@Composable
fun SiteIconBadge(
    iconKey: String,
    iconDataUrl: String?,
    tint: Color,
    containerColor: Color,
    modifier: Modifier = Modifier,
) {
    val decodedBitmap = remember(iconDataUrl) {
        val raw = iconDataUrl?.substringAfter("base64,", "")?.takeIf { it.isNotBlank() } ?: return@remember null
        runCatching {
            val bytes = Base64.getDecoder().decode(raw)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
        }.getOrNull()
    }
    Box(
        modifier = modifier
            .size(28.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(containerColor),
        contentAlignment = Alignment.Center,
    ) {
        if (decodedBitmap != null) {
            Image(
                bitmap = decodedBitmap,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .size(18.dp)
                    .clip(RoundedCornerShape(4.dp)),
            )
        } else {
            AgentoWebIcon(
                glyph = siteIconGlyph(iconKey),
                contentDescription = null,
                tint = tint,
                modifier = Modifier.size(16.dp),
            )
        }
    }
}

@Composable
fun StandaloneWebLinkCard(
    url: String,
    meta: WebLinkMeta?,
    modifier: Modifier = Modifier,
) {
    val colors = LocalRagentColors.current
    val uriHandler = LocalUriHandler.current
    val clipboard = LocalClipboardManager.current
    val parsed = remember(url) { parseWebUri(url) }
    val host = remember(parsed, meta) {
        meta?.domain?.takeIf { it.isNotBlank() } ?: normalizeWebHost(parsed?.host)
    }
    val iconKey = remember(meta, host) {
        meta?.iconKey?.takeIf { it.isNotBlank() } ?: resolveSiteIconKey(host)
    }
    val primaryTitle = remember(meta, host, url) {
        meta?.title?.takeIf { it.isNotBlank() } ?: host.ifBlank { url }
    }
    val secondarySubtitle = remember(meta, url, host) {
        if (!meta?.title.isNullOrBlank()) {
            val site = meta?.siteName?.takeIf { it.isNotBlank() && !it.equals(host, ignoreCase = true) }
            if (site != null) "$site · $host" else host
        } else {
            formatBareWebUrlLabel(url).removePrefix(host).trimStart('/').let { tail ->
                if (tail.isNotBlank()) "/$tail" else url
            }
        }
    }
    var copied by remember(url) { mutableStateOf(false) }

    Surface(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .clickable { runCatching { uriHandler.openUri(url) } }
            .semantics { contentDescription = "$primaryTitle ($url)" },
        shape = RoundedCornerShape(14.dp),
        color = colors.surfaceHigh.copy(alpha = 0.78f),
        border = null,
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 11.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            SiteIconBadge(
                iconKey = iconKey,
                iconDataUrl = meta?.iconDataUrl,
                tint = colors.linkContent,
                containerColor = colors.linkContent.copy(alpha = 0.12f),
            )
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(1.dp),
            ) {
                Text(
                    text = primaryTitle,
                    style = MaterialTheme.typography.bodyMedium.copy(
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                    ),
                    color = colors.primaryContent,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = secondarySubtitle,
                    style = MaterialTheme.typography.bodySmall.copy(fontSize = 12.sp),
                    color = colors.secondaryContent,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Box(
                modifier = Modifier
                    .size(28.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable {
                        clipboard.setText(AnnotatedString(url))
                        copied = true
                    },
                contentAlignment = Alignment.Center,
            ) {
                AgentoWebIcon(
                    glyph = if (copied) AgentoWebGlyph.Check else AgentoWebGlyph.Copy,
                    contentDescription = stringResource(R.string.agentui_copy),
                    tint = if (copied) colors.success else colors.secondaryContent,
                    modifier = Modifier.size(14.dp),
                )
            }
            AgentoWebIcon(
                glyph = AgentoWebGlyph.ExternalLink,
                contentDescription = null,
                tint = colors.linkContent,
                modifier = Modifier.size(15.dp),
            )
        }
    }
}

@Composable
fun MessageSourcesStrip(
    sources: List<WebLinkMeta>,
    modifier: Modifier = Modifier,
) {
    if (sources.isEmpty()) return
    val colors = LocalRagentColors.current
    val uriHandler = LocalUriHandler.current
    var expanded by remember(sources) { mutableStateOf(false) }

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Surface(
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .clickable { expanded = !expanded },
            shape = RoundedCornerShape(999.dp),
            color = colors.surfaceHigh.copy(alpha = 0.72f),
            border = null,
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy((-4).dp)) {
                    sources.take(3).forEach { src ->
                        Box(
                            modifier = Modifier
                                .size(16.dp)
                                .clip(RoundedCornerShape(4.dp))
                                .background(colors.linkContent.copy(alpha = 0.14f)),
                            contentAlignment = Alignment.Center,
                        ) {
                            AgentoWebIcon(
                                glyph = siteIconGlyph(src.iconKey.ifBlank { resolveSiteIconKey(src.domain) }),
                                contentDescription = null,
                                tint = colors.linkContent,
                                modifier = Modifier.size(11.dp),
                            )
                        }
                    }
                }
                Text(
                    text = stringResource(R.string.agentui_sources_count, sources.size),
                    style = MaterialTheme.typography.labelMedium.copy(
                        fontWeight = FontWeight.Medium,
                        fontSize = 12.sp,
                    ),
                    color = colors.secondaryContent,
                )
                AgentoWebIcon(
                    glyph = AgentoWebGlyph.ChevronDown,
                    contentDescription = null,
                    tint = colors.secondaryContent,
                    modifier = Modifier.size(12.dp),
                )
            }
        }

        AnimatedVisibility(visible = expanded) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                sources.forEach { src ->
                    val domain = src.domain.ifBlank { normalizeWebHost(parseWebUri(src.url)?.host) }
                    val title = src.title?.takeIf { it.isNotBlank() } ?: domain.ifBlank { src.url }
                    Surface(
                        modifier = Modifier
                            .widthIn(min = 148.dp, max = 236.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable { runCatching { uriHandler.openUri(src.url) } },
                        shape = RoundedCornerShape(12.dp),
                        color = colors.surfaceHigh.copy(alpha = 0.78f),
                        border = null,
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            SiteIconBadge(
                                iconKey = src.iconKey.ifBlank { resolveSiteIconKey(domain) },
                                iconDataUrl = src.iconDataUrl,
                                tint = colors.linkContent,
                                containerColor = colors.linkContent.copy(alpha = 0.12f),
                                modifier = Modifier.size(24.dp),
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = title,
                                    style = MaterialTheme.typography.bodySmall.copy(
                                        fontWeight = FontWeight.Medium,
                                        fontSize = 12.5.sp,
                                    ),
                                    color = colors.primaryContent,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = domain,
                                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp),
                                    color = colors.secondaryContent,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
