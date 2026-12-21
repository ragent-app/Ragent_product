package com.andysagent.ragent.core.datastore

import androidx.datastore.preferences.core.mutablePreferencesOf
import androidx.datastore.preferences.core.stringPreferencesKey
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AccountDeviceIdentityTest {
    @Test fun androidIdProducesStableOpaqueAccountDeviceId() {
        val first = stableAccountDeviceIdFromAndroidId("0123456789abcdef")
        assertEquals(first, stableAccountDeviceIdFromAndroidId("0123456789ABCDEF"))
        assertEquals("adev_android_", first?.take("adev_android_".length))
        assertEquals("adev_android_".length + 48, first?.length)
        assertNotEquals(first, stableAccountDeviceIdFromAndroidId("fedcba9876543210"))
    }

    @Test fun invalidOrUnavailableAndroidIdUsesFallbackPath() {
        assertNull(stableAccountDeviceIdFromAndroidId(null))
        assertNull(stableAccountDeviceIdFromAndroidId(""))
        assertNull(stableAccountDeviceIdFromAndroidId("9774d56d682e549c"))
        assertNull(stableAccountDeviceIdFromAndroidId("not-an-android-id"))
    }

    @Test fun scopedAccountDevicesIsolateAccountsAndMigrateLegacyOnce() {
        val prefs = mutablePreferencesOf(
            stringPreferencesKey("account_device_id") to "adev_legacy_install_1",
        )
        assertEquals("adev_legacy_install_1", ScopedAccountDeviceStorage.readLegacyAccountDeviceId(prefs))

        val bDevice = ScopedAccountDeviceStorage.getOrCreateScopedAccountDevice(prefs, "aopq_account_b")
        assertFalse(bDevice.useLegacyKey)
        assertNotEquals("adev_legacy_install_1", bDevice.deviceId)
        assertEquals(bDevice, ScopedAccountDeviceStorage.getOrCreateScopedAccountDevice(prefs, "aopq_account_b"))
        assertEquals("adev_legacy_install_1", ScopedAccountDeviceStorage.readLegacyAccountDeviceId(prefs))

        val demoDevice = ScopedAccountDeviceStorage.getOrCreateScopedAccountDevice(prefs, "demo:aopq_demo", demo = true)
        assertTrue(demoDevice.deviceId.startsWith("adev_demo_"))
        assertFalse(demoDevice.useLegacyKey)

        val migratedA = ScopedAccountDeviceStorage.migrateLegacyAccountDevice(prefs, "aopq_account_a", "adev_legacy_install_1")
        assertEquals("adev_legacy_install_1", migratedA.deviceId)
        assertTrue(migratedA.useLegacyKey)
        assertNull(ScopedAccountDeviceStorage.readLegacyAccountDeviceId(prefs))

        val cDevice = ScopedAccountDeviceStorage.getOrCreateScopedAccountDevice(prefs, "aopq_account_c")
        assertFalse(cDevice.useLegacyKey)
        assertNotEquals(bDevice.deviceId, cDevice.deviceId)
        assertNotEquals("adev_legacy_install_1", cDevice.deviceId)
    }
}
