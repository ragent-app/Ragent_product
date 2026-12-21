package com.andysagent.ragent.core.auth

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Locale

interface DeviceIdentityStore {
    fun publicKeyEncoded(): String
    fun sign(message: String): String
    fun clear()
    fun publicKeyEncoded(accountScope: String?): String = publicKeyEncoded()
    fun sign(message: String, accountScope: String?): String = sign(message)
    fun clear(accountScope: String?) {
        if (accountScope.isNullOrBlank()) clear()
    }
}

/** SHA-256 of the DER SubjectPublicKeyInfo represented by a PEM public key. */
fun devicePublicKeyFingerprint(publicKey: String): String {
    val encoded = publicKey
        .lineSequence()
        .map(String::trim)
        .filter { it.isNotEmpty() && !it.startsWith("-----") }
        .joinToString("")
    require(encoded.isNotBlank()) { "Device public key must be PEM encoded" }
    // java.util.Base64 is available from minSdk 26 and also keeps this
    // protocol utility runnable in JVM contract tests.
    val der = java.util.Base64.getDecoder().decode(encoded)
    return MessageDigest.getInstance("SHA-256").digest(der).joinToString("") {
        "%02x".format(it.toInt() and 0xff)
    }
}

/** Stable human-facing label for this installation, derived from its key. */
fun DeviceIdentityStore.defaultDeviceAlias(): String =
    "Android-${devicePublicKeyFingerprint(publicKeyEncoded()).take(8).uppercase(Locale.ROOT)}"

class AndroidDeviceIdentityStore(context: android.content.Context) : DeviceIdentityStore {
    private val defaultAlias = "ragent_device_identity_v3"
    private val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    init {
        ensureKeyPair(defaultAlias)
    }

    private fun resolveAlias(accountScope: String?): String {
        val normalized = accountScope?.trim().orEmpty()
        if (normalized.isEmpty()) return defaultAlias
        val suffix = MessageDigest.getInstance("SHA-256")
            .digest(normalized.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it.toInt() and 0xff) }
            .take(32)
        return "ragent_account_identity_v1_$suffix"
    }

    override fun publicKeyEncoded(): String = publicKeyEncoded(null)

    override fun publicKeyEncoded(accountScope: String?): String {
        val targetAlias = resolveAlias(accountScope)
        ensureKeyPair(targetAlias)
        val publicKey = keyStore.getCertificate(targetAlias).publicKey
        val der = publicKey.encoded
        val base64 = Base64.encodeToString(der, Base64.NO_WRAP)
        return buildString {
            appendLine("-----BEGIN PUBLIC KEY-----")
            base64.chunked(64).forEach { appendLine(it) }
            append("-----END PUBLIC KEY-----")
        }
    }

    /** Raw DER as standard Base64 for the Broker's device registration protocol. */
    fun brokerPublicKey(): String = java.util.Base64.getEncoder().encodeToString(
        Base64.decode(publicKeyEncoded().lineSequence().filterNot { it.startsWith("-----") }.joinToString(""), Base64.DEFAULT),
    )

    /** Signs the exact Broker canonical bytes with the app's existing device identity key. */
    fun signBrokerBytes(message: ByteArray): String {
        val privateKey = keyStore.getKey(defaultAlias, null) as PrivateKey
        val signature = Signature.getInstance("SHA256withECDSA")
        signature.initSign(privateKey)
        signature.update(message)
        return java.util.Base64.getEncoder().encodeToString(signature.sign())
    }

    override fun sign(message: String): String = sign(message, null)

    override fun sign(message: String, accountScope: String?): String {
        val targetAlias = resolveAlias(accountScope)
        ensureKeyPair(targetAlias)
        val privateKey = keyStore.getKey(targetAlias, null) as PrivateKey
        val signature = Signature.getInstance("SHA256withECDSA")
        signature.initSign(privateKey)
        signature.update(message.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(
            signature.sign(),
            Base64.NO_WRAP or Base64.URL_SAFE or Base64.NO_PADDING,
        )
    }

    override fun clear() {
        clear(null)
    }

    override fun clear(accountScope: String?) {
        val targetAlias = resolveAlias(accountScope)
        runCatching {
            keyStore.deleteEntry(targetAlias)
        }
    }

    private fun ensureKeyPair(entryAlias: String) {
        if (keyStore.containsAlias(entryAlias)) return
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").apply {
            initialize(
                KeyGenParameterSpec.Builder(entryAlias, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .build(),
            )
        }.generateKeyPair()
    }
}
