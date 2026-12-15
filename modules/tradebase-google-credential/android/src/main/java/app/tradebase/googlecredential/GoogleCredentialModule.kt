package app.tradebase.googlecredential

import android.util.Base64
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

class GoogleCredentialModule : Module() {
  private val interactive = AtomicBoolean(false)
  private val random = SecureRandom()

  override fun definition() = ModuleDefinition {
    Name("TradeBaseGoogleCredential")

    AsyncFunction("getIdToken") Coroutine { webClientId: String ->
      withContext(Dispatchers.Main.immediate) { getGoogleCredential(webClientId) }
    }

    AsyncFunction("clearCredentialState") Coroutine { ->
      val context = appContext.reactContext ?: return@Coroutine
      CredentialManager.create(context).clearCredentialState(ClearCredentialStateRequest())
    }
  }

  private suspend fun getGoogleCredential(webClientId: String): String {
    val activity = appContext.currentActivity
      ?.takeUnless { it.isFinishing || it.isDestroyed }
      ?: throw failure("ACTIVITY_UNAVAILABLE")
    if (!interactive.compareAndSet(false, true)) throw failure("IN_PROGRESS")
    try {
      val randomBytes = ByteArray(32)
      random.nextBytes(randomBytes)
      val nonce = Base64.encodeToString(randomBytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
      val option = GetSignInWithGoogleOption.Builder(webClientId).setNonce(nonce).build()
      val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
      val credential = CredentialManager.create(activity.applicationContext).getCredential(activity, request).credential
      if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
        throw failure("INVALID_CREDENTIAL")
      }
      val token = GoogleIdTokenCredential.createFrom(credential.data).idToken
      checkRequestBinding(token, webClientId, nonce)
      return token
    } catch (_: GetCredentialCancellationException) {
      throw failure("CANCELLED")
    } catch (_: NoCredentialException) {
      throw failure("NO_CREDENTIAL")
    } catch (_: GetCredentialException) {
      throw failure("UNAVAILABLE")
    } catch (_: GoogleIdTokenParsingException) {
      throw failure("INVALID_CREDENTIAL")
    } finally {
      interactive.set(false)
    }
  }

  private fun checkRequestBinding(token: String, audience: String, nonce: String) {
    val parts = token.split('.')
    if (token.length > 16384 || parts.size != 3 || parts.any { it.isEmpty() }) throw failure("INVALID_CREDENTIAL")
    // This binds the result to the current picker. Firebase validates the
    // Google signature, expiration, issuer and registered OAuth audience.
    val claims = try {
      JSONObject(String(Base64.decode(parts[1], Base64.URL_SAFE), Charsets.UTF_8))
    } catch (_: IllegalArgumentException) {
      throw failure("INVALID_CREDENTIAL")
    } catch (_: JSONException) {
      throw failure("INVALID_CREDENTIAL")
    }
    if (claims.optString("nonce") != nonce || claims.optString("aud") != audience) throw failure("INVALID_CREDENTIAL")
  }

  private fun failure(code: String) = CodedException("ERR_GOOGLE_$code", "Google sign-in could not complete.", null)
}
