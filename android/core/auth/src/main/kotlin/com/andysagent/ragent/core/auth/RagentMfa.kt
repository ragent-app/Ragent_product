package com.andysagent.ragent.core.auth

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

// The challenge, setup seed and proof only live for the current foreground flow.
// These are intentionally not data classes: generated toString would include credentials.
@Serializable
class RagentMfaVerification(
    val id: String,
    val methods: List<String>,
    val expiresAt: String,
    val publicKey: JsonObject? = null,
)

@Serializable
class RagentMfaSetup(
    val id: String,
    val method: String,
    val expiresAt: String,
    val publicKey: JsonObject? = null,
    val secret: String? = null,
    val qrDataUrl: String? = null,
    val cooldownSeconds: Int = 60,
)

@Serializable
class RagentMfaResponse(
    val status: String = "",
    val verification: RagentMfaVerification? = null,
    val setup: RagentMfaSetup? = null,
    val available: Boolean = false,
    val methods: List<String> = emptyList(),
    val supported: List<String> = emptyList(),
)

@Serializable
class RagentMfaProof(
    val id: String,
    val method: String,
    val code: String? = null,
    val credential: JsonObject? = null,
)

@Serializable
class RagentMfaChange private constructor(
    val action: String,
    val method: String,
    val password: String? = null,
    val secondFactor: RagentMfaProof? = null,
    val id: String? = null,
    val code: String? = null,
    val credential: JsonObject? = null,
) {
    companion object {
        fun start(action: String, method: String, password: String) =
            RagentMfaChange(action, method, password = password)

        fun verify(action: String, method: String, proof: RagentMfaProof) =
            RagentMfaChange(action, method, secondFactor = proof)

        fun confirm(proof: RagentMfaProof) =
            RagentMfaChange("confirm", proof.method, id = proof.id, code = proof.code, credential = proof.credential)
    }
}

interface RagentMfaClient {
    suspend fun accountMfa(accountId: String, change: RagentMfaChange?, locale: String): RagentMfaResponse
    suspend fun sendMfaCode(id: String, locale: String): Int
}

@Serializable
class RagentPasskeyOptions(val id: String, val publicKey: JsonObject, val expiresAt: String)

class RagentPasskeyLogin internal constructor(
    val options: RagentPasskeyOptions,
    internal val challenge: AccountSessionChallenge,
)

/** A password was accepted, but there is no account session yet. Never persist the continuation. */
class RagentMfaRequired internal constructor(
    val verification: RagentMfaVerification,
    internal val challenge: AccountSessionChallenge,
    internal val signature: String,
    internal val email: String,
) : Exception("Additional account verification required")
