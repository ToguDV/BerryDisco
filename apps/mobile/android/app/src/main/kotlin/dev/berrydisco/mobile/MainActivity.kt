package dev.berrydisco.mobile

// The media session shares this activity's Flutter engine, which is what keeps
// playback alive while the app is in the background (audio_service Android setup:
// the activity must inherit one of audio_service's FlutterActivity subclasses).
import com.ryanheise.audioservice.AudioServiceActivity

class MainActivity : AudioServiceActivity()
