import type { ExpoConfig, ConfigContext } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'JARVIS ROG',
  slug: 'smiley',
  owner: 'smiley007s-team',
  version: '0.4.1',
  orientation: 'portrait',
  scheme: 'jarvisrog',
  userInterfaceStyle: 'dark',
  newArchEnabled: true,
  android: {
    package: 'com.app.localjarviscoach',
    versionCode: 2026122501,
    permissions: [
      'INTERNET',
      'RECORD_AUDIO',
      'POST_NOTIFICATIONS',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_MICROPHONE',
      'WAKE_LOCK',
      // Phone access (Settings → Phone access). Each is asked for separately.
      'READ_CONTACTS',
      'READ_SMS',
      'READ_CALL_LOG',
      'READ_CALENDAR',
      // Eyes: the live camera page while it is on screen, and one photo when the owner asks "what do you see?".
      'CAMERA',
      // Keeps the brain, eyes and voice in Download/JARVIS for good: they
      // survive closing, updating and reinstalling the app ("All files access").
      'MANAGE_EXTERNAL_STORAGE',
      // Timers and alarms by voice, handed to the Clock app (a normal permission).
      'com.android.alarm.permission.SET_ALARM',
    ],
  },
  plugins: [
    'expo-router',
    'expo-system-ui',
    'expo-secure-store',
    'expo-sqlite',
    [
      'expo-image-picker',
      {
        cameraPermission: 'JARVIS opens the camera only when you ask what it sees, for one photo described on this phone.',
        photosPermission: false,
        // Never set microphonePermission: false here. This plugin then BLOCKS
        // RECORD_AUDIO for the whole app (tools:node="remove"), and Android
        // stops listing a microphone permission for JARVIS at all.
        microphonePermission: 'JARVIS uses the microphone only during a visible voice session you start.',
      },
    ],
    [
      'expo-camera',
      {
        cameraPermission: 'JARVIS shows the camera only on its camera page, and takes one photo when you ask what it sees. Nothing is recorded.',
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    [
      'react-native-audio-api',
      {
        iosBackgroundMode: false,
        iosMicrophonePermission: 'JARVIS uses the microphone only during a visible voice session you start.',
        androidPermissions: [
          'android.permission.RECORD_AUDIO',
          'android.permission.FOREGROUND_SERVICE',
          'android.permission.FOREGROUND_SERVICE_MICROPHONE',
          'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
        ],
        androidForegroundService: true,
        // mediaPlayback is the fallback type when Android refuses the
        // microphone one (scripts/patch-react-native-audio-api.mjs).
        androidFSTypes: ['microphone', 'mediaPlayback'],
      },
    ],
    './plugins/withJarvisAssistant',
    // Keeps cold EAS builds well inside the free tier's 45-minute limit.
    './plugins/withFastAndroidBuild',
    [
      'llama.rn',
      {
        enableEntitlements: true,
        entitlementsProfile: 'production',
        forceCxx20: true,
        enableOpenCLAndHexagon: true,
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          compileSdkVersion: 36,
          targetSdkVersion: 36,
          minSdkVersion: 24,
          usesCleartextTraffic: true,
          // Compress JNI libraries for download; Android extracts them on install.
          useLegacyPackaging: true,
          packagingOptions: {
            // These engines have no JNI bridges in the pinned ROG variant set.
            exclude: [
              '**/librnllama_v8.so',
              '**/librnllama_v8_2.so',
              '**/librnllama_v8_2_dotprod.so',
              '**/librnllama_v8_2_i8mm.so',
            ],
          },
        },
      },
    ],
  ],
  extra: {
    ...(config.extra ?? {}),
    eas: {
      projectId: 'eda56376-aa74-45d7-b652-68d661a9da9e',
    },
  },
  experiments: {
    typedRoutes: true,
  },
});
