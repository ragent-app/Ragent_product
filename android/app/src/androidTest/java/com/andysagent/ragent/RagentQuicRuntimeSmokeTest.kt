package com.andysagent.ragent

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.andysagent.ragent.core.p2p.GomobileQuicEngine
import org.junit.Test
import org.junit.runner.RunWith

/** Verifies that the final app can initialize the packaged Go QUIC/ICE native runtime (`libgojni.so`). */
@RunWith(AndroidJUnit4::class)
class RagentQuicRuntimeSmokeTest {

    @Test
    fun realQuicNativeRuntimeInitializes() {
        GomobileQuicEngine.touch()
    }
}
