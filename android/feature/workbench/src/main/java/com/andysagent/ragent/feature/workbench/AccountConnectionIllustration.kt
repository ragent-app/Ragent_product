package com.andysagent.ragent.feature.workbench

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.andysagent.ragent.core.designsystem.AgentoDevicePairArtwork

@Composable
internal fun AccountConnectionIllustration(compact: Boolean, modifier: Modifier = Modifier) {
    AgentoDevicePairArtwork(compact, stringResource(R.string.sign_in_guide_connection_path_description), modifier)
}
