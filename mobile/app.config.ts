import type { ExpoConfig } from 'expo/config';
import { version } from '../package.json';
import { serverConfig, smokeCollectorOrigin } from './src/config/servers.ts';

const server = serverConfig(process.env.REALTI_SERVER, process.env.REALTI_LOCAL_PORT, process.env.REALTI_LOCAL_SCHEME);
const host = new URL(server.serverOrigin).host;
const appleTeamId = process.env.APPLE_TEAM_ID;
const smoke = process.env.REALTI_SMOKE === '1' && server.server === 'local';
if (smoke && !/^[A-Z0-9]{10}$/.test(appleTeamId ?? '')) {
  throw new Error('Local simulator smoke requires APPLE_TEAM_ID as 10 uppercase alphanumeric characters');
}
const applicationIdentifier = `${appleTeamId}.com.jongodb.realti`;

const config: ExpoConfig = {
  name: 'Realti', slug: 'realti', scheme: 'realti', version,
  orientation: 'portrait', platforms: ['ios'],
  icon: './assets/icon.png',
  plugins: [
    'expo-router', 'expo-secure-store',
    ['expo-splash-screen', {
      image: './assets/splash.png', resizeMode: 'contain', backgroundColor: '#f4f5f3',
    }],
  ],
  extra: { ...server, ...(smoke ? { smokeCsp: true, smokeCspOrigin: smokeCollectorOrigin(process.env.REALTI_SMOKE_CSP_PORT) } : {}) },
  ios: {
    bundleIdentifier: 'com.jongodb.realti', supportsTablet: false,
    buildNumber: process.env.REALTI_BUILD_NUMBER ?? '1',
    appleTeamId,
    ...(smoke ? { entitlements: {
      'application-identifier': applicationIdentifier,
      'keychain-access-groups': [applicationIdentifier],
    } } : {}),
    associatedDomains: [`applinks:${host}`, `webcredentials:${host}`],
    infoPlist: {
      NSCameraUsageDescription: 'Realti uses the camera when you take a photo of a home to add to your search.',
      NSPhotoLibraryUsageDescription: 'Realti opens your photo library when you choose photos of a home to add to your search.',
      ...(server.server === 'local' ? { NSAppTransportSecurity: { NSAllowsLocalNetworking: true } } : {}),
    },
    privacyManifests: {
      NSPrivacyTracking: false, NSPrivacyTrackingDomains: [],
      NSPrivacyCollectedDataTypes: [
        'EmailAddress', 'Name', 'UserID', 'PhotosorVideos', 'OtherUserContent', 'OtherFinancialInfo', 'CrashData',
      ].map(type => ({
        NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`,
        NSPrivacyCollectedDataTypeLinked: true,
        NSPrivacyCollectedDataTypeTracking: false,
        NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
      })),
      NSPrivacyAccessedAPITypes: [
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace', NSPrivacyAccessedAPITypeReasons: ['E174.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
      ],
    },
  },
};
export default config;
