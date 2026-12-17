import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.kodax.hub',
  appName: 'Kodax',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    allowNavigation: [
      '*.firebaseapp.com',
      '*.googleapis.com',
      'accounts.google.com',
      '*.google.com',
      'res.cloudinary.com',
      'api.cloudinary.com',
      '*.zegocloud.com',
      '*.zego.im',
      '*.run.app',
      'kodaxapp.ai.studio',
      '*.ai.studio',
    ],
  },
  android: {
    captureInput: true,
    allowMixedContent: false,
  },
};

export default config;
