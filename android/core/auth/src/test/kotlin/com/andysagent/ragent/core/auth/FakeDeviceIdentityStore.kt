package com.andysagent.ragent.core.auth

import java.security.KeyPairGenerator
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64

class FakeDeviceIdentityStore : DeviceIdentityStore {
    private val keyPair = generateEcKeyPair()
    private val scopedKeyPairs = mutableMapOf<String, java.security.KeyPair>()
    private val clearedScopes = mutableSetOf<String>()
    private var cleared = false

    private fun generateEcKeyPair(): java.security.KeyPair {
        val generator = KeyPairGenerator.getInstance("EC")
        generator.initialize(ECGenParameterSpec("secp256r1"), java.security.SecureRandom())
        return generator.generateKeyPair()
    }

    private fun normalizeScope(accountScope: String?): String? =
        accountScope?.trim()?.takeIf { it.isNotEmpty() }

    private fun keyPairFor(accountScope: String?): java.security.KeyPair {
        val scope = normalizeScope(accountScope)
        if (scope == null) {
            check(!cleared) { "Identity store has been cleared" }
            return keyPair
        }
        check(scope !in clearedScopes) { "Scoped identity store has been cleared" }
        return scopedKeyPairs.getOrPut(scope) { generateEcKeyPair() }
    }

    override fun publicKeyEncoded(): String = publicKeyEncoded(null)

    override fun publicKeyEncoded(accountScope: String?): String {
        val der = keyPairFor(accountScope).public.encoded
        val base64 = Base64.getEncoder().encodeToString(der)
        return buildString {
            appendLine("-----BEGIN PUBLIC KEY-----")
            base64.chunked(64).forEach { appendLine(it) }
            append("-----END PUBLIC KEY-----")
        }
    }

    override fun sign(message: String): String = sign(message, null)

    override fun sign(message: String, accountScope: String?): String {
        val signature = Signature.getInstance("SHA256withECDSA")
        signature.initSign(keyPairFor(accountScope).private)
        signature.update(message.toByteArray(Charsets.UTF_8))
        return Base64.getUrlEncoder().withoutPadding().encodeToString(signature.sign())
    }

    override fun clear() {
        cleared = true
        clearedScopes.clear()
        scopedKeyPairs.clear()
    }

    override fun clear(accountScope: String?) {
        val scope = normalizeScope(accountScope)
        if (scope == null) clear()
        else {
            clearedScopes.add(scope)
            scopedKeyPairs.remove(scope)
        }
    }

    val isCleared: Boolean get() = cleared
}
