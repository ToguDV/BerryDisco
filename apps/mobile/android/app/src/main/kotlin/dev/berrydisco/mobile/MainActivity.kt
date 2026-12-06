package dev.berrydisco.mobile

// The media session shares this activity's Flutter engine, which is what keeps
// playback alive while the app is in the background (audio_service Android setup:
// the activity must inherit one of audio_service's FlutterActivity subclasses).
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import com.ryanheise.audioservice.AudioServiceActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/**
 * Window-level hardening the Dart layer cannot reach (`docs/SECURITY.md` §4.2 M8/M9).
 *
 * * `FLAG_SECURE` is toggled from Dart: on for the credentials screen, off for the player,
 *   because a screenshot of a playing track is legitimate and nothing secret is on it.
 * * `filterTouchesWhenObscured` is on for every touch in the app: it is the platform's answer
 *   to tapjacking, and applying it to the decor view covers the submit buttons and every
 *   destructive action without each screen having to opt in.
 * * API 33+ recents snapshots are disabled, which is the compensating control for the player
 *   keeping its screen capturable: the queue does not appear in the recents thumbnail.
 */
class MainActivity : AudioServiceActivity() {
    private val windowChannel = "dev.berrydisco.mobile/window"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.decorView.filterTouchesWhenObscured = true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            setRecentsScreenshotEnabled(false)
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, windowChannel)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "setSecure" -> {
                        setSecure(call.arguments == true)
                        result.success(null)
                    }
                    else -> result.notImplemented()
                }
            }
    }

    private fun setSecure(secure: Boolean) {
        if (secure) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
    }
}
