import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const plist = require('@expo/plist').default;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Validate effective -showBuildSettings -json output before the same simulator build. */
export function verifySimulatorBuildSettings(rawJSON) {
  let records;
  try { records = JSON.parse(rawJSON); }
  catch { throw new Error('Simulator build settings must be valid Xcode JSON'); }
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('Simulator build settings must be a nonempty Xcode array');
  }
  const required = {
    PLATFORM_NAME: 'iphonesimulator', CODE_SIGN_IDENTITY: '-',
    CODE_SIGNING_ALLOWED: 'YES', CODE_SIGN_STYLE: 'Manual',
  };
  for (const record of records) {
    if (!isRecord(record) || !isRecord(record.buildSettings)) {
      throw new Error('Simulator build settings require a buildSettings record for every target');
    }
    const settings = record.buildSettings;
    for (const [key, expected] of Object.entries(required)) {
      if (settings[key] !== expected) throw new Error(`Simulator build settings require ${key}=${expected}`);
    }
    const sdk = settings.SDKROOT;
    if (typeof sdk !== 'string' || !/^(?:iphonesimulator(?:[0-9]+(?:\.[0-9]+)*)?|\/.*\/iPhoneSimulator(?:[0-9]+(?:\.[0-9]+)*)?\.sdk)$/.test(sdk)) {
      throw new Error('Simulator build settings require SDKROOT=iphonesimulator SDK');
    }
    for (const key of ['DEVELOPMENT_TEAM', 'PROVISIONING_PROFILE', 'PROVISIONING_PROFILE_SPECIFIER', 'EXPANDED_PROVISIONING_PROFILE']) {
      if (key in settings && settings[key] !== '') {
        throw new Error(`Simulator build settings require empty or absent ${key}`);
      }
    }
    // SDK support and conditional capability constants do not select a profile.
    if ('PROVISIONING_PROFILE_REQUIRED' in settings && settings.PROVISIONING_PROFILE_REQUIRED !== 'NO') {
      throw new Error('Simulator build settings require PROVISIONING_PROFILE_REQUIRED=NO');
    }
  }
  return records;
}

/** Inspect embedded entitlements without changing them; preserve all keys for the receipt. */
export function verifySimulatorEntitlements(xml, expectedAppID) {
  let entitlements;
  try { entitlements = plist.parse(xml); }
  catch { throw new Error('Simulator entitlements must be a valid XML plist'); }
  if (!isRecord(entitlements) || entitlements['application-identifier'] !== expectedAppID) {
    throw new Error('Simulator entitlements application-identifier must match the expected app ID');
  }
  const groups = entitlements['keychain-access-groups'];
  if (!Array.isArray(groups) || !groups.includes(expectedAppID)) {
    throw new Error('Simulator entitlements keychain-access-groups must contain the expected app ID');
  }
  return entitlements;
}
