import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.investio.app',
  appName: 'INVESTIO',
  webDir: 'out',
  server: {
    url: 'http://localhost:3000',
    androidScheme: 'https',
    iosScheme: 'https',
    cleartext: true
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 2000,
      launchAutoHide: true,
      backgroundColor: '#0b0d12',
      showSpinner: false
    },
    StatusBar: {
      style: 'dark',
      backgroundColor: '#0b0d12'
    },
    Keyboard: {
      resize: 'body',
      style: 'dark',
      resizeOnFullScreen: true
    },
    App: {
      launchUrl: '/'
    },
    Device: {},
    Network: {},
    LocalNotifications: {
      smallIcon: 'ic_stat_investio',
      iconColor: '#00B8D4'
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert']
    },
    Camera: {},
    Geolocation: {
      permissions: ['location', 'precise']
    },
    Filesystem: {},
    Preferences: {},
    Share: {},
    Haptics: {}
  },
  ios: {
    contentInset: 'automatic',
    scrollEnabled: true,
    backgroundColor: '#0b0d12',
    allowsLinkPreview: false
  },
  android: {
    allowMixedContent: true,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    backgroundColor: '#0b0d12',
    overrideUserAgent: '',
    buildOptions: {
      keystorePath: 'release.keystore',
      keystoreAlias: 'investio',
      keystorePassword: '*****'
    }
  }
};

export default config;