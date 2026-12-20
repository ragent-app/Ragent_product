package com.andysagent.ragent.core.designsystem

import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Quiet navigation chrome keeps the settings content in focus. */
@Composable
fun AgentoSettingsHeader(
    title: String,
    onBack: (() -> Unit)?,
    backDescription: String,
    modifier: Modifier = Modifier,
    backModifier: Modifier = Modifier,
    backEnabled: Boolean = true,
    subtitle: String? = null,
    onRefresh: (() -> Unit)? = null,
    refreshDescription: String = title,
    refreshing: Boolean = false,
    refreshGlyph: AgentoWebGlyph = AgentoWebGlyph.Refresh,
) {
    val colors = LocalRagentColors.current
    Row(
        modifier = modifier.fillMaxWidth().heightIn(min = 65.dp)
            .padding(start = 13.dp, end = 13.dp, top = 10.dp, bottom = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onBack != null) {
            MobileList.Action(AgentoWebGlyph.ChevronLeft, backDescription, onBack,
                modifier = backModifier, detail = true, enabled = backEnabled)
        } else Spacer(Modifier.width(48.dp))
        Box(Modifier.weight(1f).padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
                Column(Modifier.padding(vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(title, color = colors.primaryContent,
                        style = MaterialTheme.typography.titleMedium.copy(fontSize = 17.sp, lineHeight = 24.sp, letterSpacing = (-.45).sp, fontWeight = FontWeight(630), lineBreak = LineBreak.Heading),
                        textAlign = TextAlign.Center)
                    subtitle?.takeIf { it.isNotBlank() }?.let {
                        Text(it, color = colors.secondaryContent, style = MaterialTheme.typography.labelSmall,
                            maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                    }
                }
        }
        if (onRefresh != null) {
            MobileList.Action(refreshGlyph, refreshDescription, onRefresh,
                detail = true, enabled = !refreshing, loading = refreshing)
        } else Spacer(Modifier.width(48.dp))
    }
}
