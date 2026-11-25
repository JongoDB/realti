import { Buffer } from 'node:buffer';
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

/** Decode otool's little-endian arm64 words or x86_64 bytes from one selected slice. */
export function decodeSimulatorEntitlements(dump, architecture) {
  const bytes = [];
  if (!['arm64', 'x86_64'].includes(architecture)) throw new Error('Simulator entitlements require a supported architecture');
  for (const line of dump.trim().split('\n')) {
    const match = /^([0-9a-f]+)\s+(.+?)\s*$/i.exec(line);
    if (!match) throw new Error('Simulator entitlements require a valid otool section');
    for (const word of match[2].split(/\s+/)) {
      const width = architecture === 'arm64' && word.length === 8 ? 4 : 1;
      if (!new RegExp(`^[0-9a-f]{${width * 2}}$`, 'i').test(word)) {
        throw new Error('Simulator entitlements contain invalid section data');
      }
      const data = Buffer.from(word, 'hex');
      bytes.push(width === 4 ? data.reverse() : data);
    }
  }
  const xml = Buffer.concat(bytes).toString('utf8').replace(/\0+$/, '');
  try { if (!isRecord(plist.parse(xml))) throw new Error(); }
  catch { throw new Error('Simulator entitlements section must contain an XML plist dictionary'); }
  return xml;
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
