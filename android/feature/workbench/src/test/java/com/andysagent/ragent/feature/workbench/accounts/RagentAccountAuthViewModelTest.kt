package com.andysagent.ragent.feature.workbench.accounts

import com.andysagent.ragent.core.auth.AccountSessionException
import com.andysagent.ragent.core.domain.GoogleAccountProfile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

@OptIn(ExperimentalCoroutinesApi::class)
class RagentAccountAuthViewModelTest {
    @Test
    fun `register sends code, validates input, completes registration, and clears secrets`() = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        try {
            var codePurpose = ""
            var registeredEmail = ""
            val vm = RagentAccountAuthViewModel(
                signIn = { _, _ -> error("unexpected sign-in") },
                sendCode = { _, purpose ->
                    codePurpose = purpose
                    60
                },
                register = { email, code, password, name ->
                    registeredEmail = email
                    assertEquals("123456", code)
                    assertEquals("StrongPass10!", password)
                    assertEquals("Alice", name)
                    GoogleAccountProfile(displayName = "Alice", email = email, photoUrl = null)
                },
                resetPassword = { _, _, _ -> error("unexpected reset") },
            )
            vm.open(RagentAuthMode.Register)
            vm.emailChanged("alice@example.com")
            assertTrue(vm.state.value.canSendCode)
            vm.requestEmailCode()
            runCurrent()
            assertEquals("register", codePurpose)
            assertTrue(vm.state.value.infoCodeSent)
            assertEquals(60, vm.state.value.codeCooldownSeconds)
            assertFalse(vm.state.value.canSendCode)
            advanceTimeBy(60_000L)
            runCurrent()
            assertTrue(vm.state.value.canSendCode)

            vm.codeChanged("123456")
            vm.passwordChanged("StrongPass10!")
            vm.displayNameChanged("Alice")
            assertTrue(vm.state.value.canSubmit)
            assertFalse(vm.state.value.toString().contains("StrongPass10!"))

            vm.submit()
            advanceUntilIdle()
            assertEquals("alice@example.com", registeredEmail)
            assertEquals("Alice", vm.state.value.signedInProfile?.displayName)
            assertEquals("", vm.state.value.password)
            assertFalse(vm.state.value.open)
        } finally {
            Dispatchers.resetMain()
        }
    }

    @Test
    fun `reset password switches back to sign in with email prefilled and password cleared`() = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        try {
            var resetCalled = false
            val vm = RagentAccountAuthViewModel(
                signIn = { _, _ -> error("unexpected sign-in") },
                sendCode = { _, _ -> 60 },
                register = { _, _, _, _ -> error("unexpected register") },
                resetPassword = { email, code, newPassword ->
                    resetCalled = true
                    assertEquals("alice@example.com", email)
                    assertEquals("654321", code)
                    assertEquals("NewPass12345!", newPassword)
                },
            )
            vm.open(RagentAuthMode.ResetPassword)
            vm.emailChanged("alice@example.com")
            vm.codeChanged("654321")
            vm.passwordChanged("NewPass12345!")
            vm.submit()
            advanceUntilIdle()
            assertTrue(resetCalled)
            assertEquals(RagentAuthMode.SignIn, vm.state.value.mode)
            assertEquals("alice@example.com", vm.state.value.identifier)
            assertEquals("", vm.state.value.password)
            assertTrue(vm.state.value.infoPasswordReset)
        } finally {
            Dispatchers.resetMain()
        }
    }

    @Test
    fun `email taken error maps cleanly and clears password`() = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        try {
            val vm = RagentAccountAuthViewModel(
                signIn = { _, _ -> error("unexpected") },
                sendCode = { _, _ -> throw AccountSessionException(409, "ragent_auth_email_taken", "exists") },
                register = { _, _, _, _ -> error("unexpected") },
                resetPassword = { _, _, _ -> error("unexpected") },
            )
            vm.open(RagentAuthMode.Register)
            vm.emailChanged("taken@example.com")
            vm.requestEmailCode()
            advanceUntilIdle()
            assertEquals(RagentAuthError.EmailTaken, vm.state.value.error)
            assertEquals("", vm.state.value.password)
        } finally {
            Dispatchers.resetMain()
        }
    }

    @Test
    fun `two-phase binding errors, code cooldown retryAfter, and mode switch cancellation map cleanly`() = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        try {
            assertEquals(RagentAuthError.DeviceMismatch, accountAuthError(AccountSessionException(403, "owner_auth_account_device_mismatch", "mismatch")))
            assertEquals(RagentAuthError.BindingRevoked, accountAuthError(AccountSessionException(403, "owner_auth_binding_revoked", "revoked", recoveryAction = "rebind_new_device")))
            assertEquals(RagentAuthError.BindingExpired, accountAuthError(AccountSessionException(410, "owner_auth_binding_expired", "expired")))
            assertEquals(RagentAuthError.BindingExpired, accountAuthError(AccountSessionException(403, "owner_auth_binding_mismatch", "mismatch")))

            val vm = RagentAccountAuthViewModel(
                signIn = { _, _ -> error("unexpected") },
                sendCode = { _, _ -> throw AccountSessionException(429, "ragent_auth_code_cooldown", "wait", retryAfterMs = 25_000L) },
                register = { _, _, _, _ -> error("unexpected") },
                resetPassword = { _, _, _ -> error("unexpected") },
            )
            vm.open(RagentAuthMode.Register)
            vm.emailChanged("cooldown@example.com")
            vm.requestEmailCode()
            runCurrent()
            assertEquals(RagentAuthError.CodeCooldown, vm.state.value.error)
            assertEquals(25, vm.state.value.codeCooldownSeconds)

            vm.selectMode(RagentAuthMode.SignIn)
            assertEquals(RagentAuthMode.SignIn, vm.state.value.mode)
            assertEquals(0, vm.state.value.codeCooldownSeconds)
            assertEquals(null, vm.state.value.error)
        } finally {
            Dispatchers.resetMain()
        }
    }
}
