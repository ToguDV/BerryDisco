package expo.modules.uploadkeepalive

import android.content.Context
import androidx.core.content.ContextCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Bridge for `data/nativeKeepAlive.ts`: begin/update start (or refresh) the foreground
 * service, end stops it. Every call is a no-op in JS when this module is absent (web, tests).
 */
class UploadKeepAliveModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.AppContextLost()

  override fun definition() = ModuleDefinition {
    Name("UploadKeepAlive")

    AsyncFunction("begin") { label: String ->
      ContextCompat.startForegroundService(context, UploadForegroundService.startIntent(context, label))
    }

    AsyncFunction("update") { label: String ->
      ContextCompat.startForegroundService(context, UploadForegroundService.startIntent(context, label))
    }

    AsyncFunction("end") {
      context.startService(UploadForegroundService.stopIntent(context))
    }
  }
}
