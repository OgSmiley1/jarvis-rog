import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const target = resolve(
  process.cwd(),
  'node_modules/react-native-audio-api/android/src/main/java/com/swmansion/audioapi/AudioAPIModule.kt',
);

let source = readFileSync(target, 'utf8');

if (
  source.includes('context.assertOnJSQueueThread()') &&
  source.includes('mHybridData = initHybrid(workletsModule, jsContext, jsCallInvokerHolder)')
) {
  console.log('[JARVIS] react-native-audio-api initHybrid fix already present.');
} else {
  patchInitHybrid();
}
patchForegroundService();

function patchInitHybrid() {
const vulnerableHybrid = '  private val mHybridData: HybridData';
if (!source.includes(vulnerableHybrid)) {
  throw new Error(
    '[JARVIS] AudioAPIModule.kt does not match the audited react-native-audio-api 0.9.3 source. Refusing to patch an unknown native layout.',
  );
}
source = source.replace(
  vulnerableHybrid,
  '  private lateinit var mHybridData: HybridData',
);

const vulnerableInit = `  init {
    try {
      System.loadLibrary("react-native-audio-api")
      val jsCallInvokerHolder = reactContext.jsCallInvokerHolder as CallInvokerHolderImpl

      var workletsModule: Any? = null
      if (BuildConfig.RN_AUDIO_API_ENABLE_WORKLETS) {
        try {
          workletsModule = reactContext.getNativeModule("WorkletsModule")
        } catch (ex: Exception) {
          throw RuntimeException("WorkletsModule not found - make sure react-native-worklets is properly installed")
        }
      }
      mHybridData = initHybrid(workletsModule, reactContext.javaScriptContextHolder!!.get(), jsCallInvokerHolder)
    } catch (exception: UnsatisfiedLinkError) {
      throw RuntimeException("Could not load native module AudioAPIModule", exception)
    }
  }

  override fun install(): Boolean {
    MediaSessionManager.initialize(WeakReference(this), reactContext)
    injectJSIBindings()

    return true
  }`;

const fixedInit = `  init {
    try {
      System.loadLibrary("react-native-audio-api")
    } catch (exception: UnsatisfiedLinkError) {
      throw RuntimeException("Could not load native module AudioAPIModule", exception)
    }
  }

  @OptIn(markerClass = [FrameworkAPI::class])
  override fun install(): Boolean {
    val context = reactContext.get() ?: return false
    context.assertOnJSQueueThread()

    val jsContext = context.javaScriptContextHolder!!.get()
    val jsCallInvokerHolder = context.jsCallInvokerHolder as CallInvokerHolderImpl

    var workletsModule: Any? = null
    if (BuildConfig.RN_AUDIO_API_ENABLE_WORKLETS) {
      try {
        workletsModule = context.getNativeModule("WorkletsModule")
      } catch (_: Exception) {
        throw RuntimeException("WorkletsModule not found - make sure react-native-worklets is properly installed")
      }
    }

    mHybridData = initHybrid(workletsModule, jsContext, jsCallInvokerHolder)
    MediaSessionManager.initialize(WeakReference(this), reactContext)
    injectJSIBindings()

    return true
  }`;

if (!source.includes(vulnerableInit)) {
  throw new Error(
    '[JARVIS] Expected vulnerable AudioAPIModule init/install block was not found. Refusing a partial patch.',
  );
}

source = source.replace(vulnerableInit, fixedInit);

if (
  !source.includes('context.assertOnJSQueueThread()') ||
  !source.includes('mHybridData = initHybrid(workletsModule, jsContext, jsCallInvokerHolder)') ||
  source.includes('mHybridData = initHybrid(workletsModule, reactContext.javaScriptContextHolder!!.get(), jsCallInvokerHolder)')
) {
  throw new Error('[JARVIS] Audio API patch verification failed.');
}

writeFileSync(target, source);
console.log('[JARVIS] Backported upstream react-native-audio-api PR #971 startup crash fix.');
}

/**
 * Playing sound must never be able to kill the app.
 *
 * 0.9.3 starts its foreground service for players as well as recorders, always
 * with the manifest's type. Ours is the microphone type, which Android 14+
 * refuses without RECORD_AUDIO. The library catches that refusal and stops
 * itself without ever calling startForeground(), so Android then kills the
 * whole app ("did not then call Service.startForeground()").
 *
 * Fix: only a recorder, with the permission granted, starts the service; and a
 * refused microphone type falls back to mediaPlayback, which keeps the promise.
 */
function patchForegroundService() {
  const dir = 'node_modules/react-native-audio-api/android/src/main/java/com/swmansion/audioapi/system';
  const replaceOnce = (file, from, to, marker) => {
    const path = resolve(process.cwd(), dir, file);
    const before = readFileSync(path, 'utf8');
    if (before.includes(marker)) return;
    if (!before.includes(from)) throw new Error(`[JARVIS] ${file} does not match the audited 0.9.3 source. Refusing to patch.`);
    writeFileSync(path, before.replace(from, to));
  };

  replaceOnce(
    'MediaSessionManager.kt',
    `    if (nativeAudioPlayers.isNotEmpty() || nativeAudioRecorders.isNotEmpty()) {
      startForegroundService()
    }`,
    `    // JARVIS: only a permitted recorder needs the microphone service.
    if (nativeAudioRecorders.isNotEmpty() && checkRecordingPermissions() == "Granted") {
      try {
        startForegroundService()
      } catch (ex: Exception) {
        android.util.Log.e("AudioManagerModule", "Foreground service refused: \${ex.message}")
      }
    }`,
    'JARVIS: only a permitted recorder',
  );
  replaceOnce(
    'MediaSessionManager.kt',
    'if (nativeAudioPlayers.isEmpty() && nativeAudioRecorders.isEmpty()) {',
    'if (nativeAudioRecorders.isEmpty()) { // JARVIS: players never hold the service',
    'JARVIS: players never hold the service',
  );
  replaceOnce(
    'MediaNotificationManager.kt',
    `              startForeground(
                MediaSessionManager.NOTIFICATION_ID,
                notification!!,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MANIFEST,
              )`,
    `              // JARVIS: a refused microphone type must still become foreground.
              try {
                startForeground(
                  MediaSessionManager.NOTIFICATION_ID,
                  notification!!,
                  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else ServiceInfo.FOREGROUND_SERVICE_TYPE_MANIFEST,
                )
              } catch (refused: SecurityException) {
                Log.e("AudioManagerModule", "Microphone service refused: \${refused.message}")
                startForeground(
                  MediaSessionManager.NOTIFICATION_ID,
                  notification!!,
                  ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
                )
              }`,
    'JARVIS: a refused microphone type',
  );
  console.log('[JARVIS] react-native-audio-api foreground service patch in place.');
}
