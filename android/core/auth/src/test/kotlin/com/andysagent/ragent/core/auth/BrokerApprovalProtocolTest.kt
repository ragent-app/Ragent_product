package com.andysagent.ragent.core.auth

import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.time.Instant
import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class BrokerApprovalProtocolTest {
    private val createdAt = Instant.parse("2026-10-22T01:02:03.123456789Z")
    private val enrollment = BrokerEnrollmentChallenge(
        enrollmentId = "enroll-1",
        brokerInstallationId = "broker-1",
        policyGeneration = 7,
        ownerId = "owner-1",
        deviceId = "1".repeat(64),
        publicKeyFingerprint = "1".repeat(64),
        nonce = "nonce-1",
        verificationCode = "12345678",
        createdAt = createdAt,
        expiresAt = createdAt.plusSeconds(300),
    )
    private val approval = BrokerApprovalChallenge(
        brokerInstallationId = "broker-1",
        ownerId = "owner-1",
        policyGeneration = 7,
        requestId = "req-1",
        operation = "service.restart",
        targetId = "Ragent-Broker-QA-Target",
        targetFingerprint = "a".repeat(64),
        sessionId = "session-1",
        runId = "run-1",
        turnId = "turn-1",
        actionId = "action-1",
        nonce = "nonce-1",
        createdAt = createdAt,
        expiresAt = createdAt.plusSeconds(120),
    )

    @Test
    fun canonicalBytesMatchWindowsBrokerGoldenVectors() {
        assertEquals("c6124e6610dcb9e8e9fc1835223acb651d450be58c2efbd6cf7c5eefd8a7186d", digest(BrokerApprovalProtocol.deviceEnrollmentSignatureBytes(enrollment)))
        assertEquals("e20bdf76f8e2c16349fc32d85a2a547d425463fd95120a88bc450a85f1d437d4", digest(BrokerApprovalProtocol.brokerEnrollmentSignatureBytes(enrollment)))
        assertEquals("ba01b646d2898d96282e21242f2a4570cc96d2ed6507dcf98f13f33bc5c99f34", digest(BrokerApprovalProtocol.enrollmentCodeBytes(enrollment)))
        assertEquals("20674374", BrokerApprovalProtocol.expectedEnrollmentCode(enrollment))
        assertEquals("4379b6881a303504f8150f25961c6b123c8a55e2aa89a432bae08742f051a167", digest(BrokerApprovalProtocol.deviceDecisionSignatureBytes(approval, "approve")))
        assertEquals("2f24517cd24bac01b3af2e94d7a88168d562c7792cdfe6c814436cbaeb9e1287", digest(BrokerApprovalProtocol.brokerApprovalSignatureBytes(approval)))
    }

    @Test
    fun brokerSignatureVerifiesAndChallengeChangesInvalidateIt() {
        val generator = KeyPairGenerator.getInstance("EC").apply {
            initialize(ECGenParameterSpec("secp256r1"))
        }
        val pair = generator.generateKeyPair()
        val message = BrokerApprovalProtocol.brokerEnrollmentSignatureBytes(enrollment)
        val signer = Signature.getInstance("SHA256withECDSA").apply {
            initSign(pair.private)
            update(message)
        }
        val publicKey = Base64.getEncoder().encodeToString(pair.public.encoded)
        val signature = Base64.getEncoder().encodeToString(signer.sign())
        assertTrue(BrokerApprovalProtocol.verifyBrokerSignature(publicKey, signature, message))
        val changed = enrollment.copy(ownerId = "other-owner")
        assertFalse(BrokerApprovalProtocol.verifyBrokerSignature(
            publicKey,
            signature,
            BrokerApprovalProtocol.brokerEnrollmentSignatureBytes(changed),
        ))
    }

    @Test
    fun approvalRejectsAnArbitraryTarget() {
        val changed = approval.copy(targetId = "other-service")
        kotlin.test.assertFailsWith<IllegalArgumentException> {
            BrokerApprovalProtocol.brokerApprovalSignatureBytes(changed)
        }
    }

    private fun digest(value: ByteArray): String = MessageDigest.getInstance("SHA-256")
        .digest(value)
        .joinToString("") { "%02x".format(it.toInt() and 0xff) }
}
