import * as SecureStore from 'expo-secure-store';
import { Settings } from 'react-native';

const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
export const storage = {
  getItem: (key: string) => SecureStore.getItem(key, options),
  setItem: (key: string, value: string) => SecureStore.setItem(key, value, options),
  getItemAsync: (key: string) => SecureStore.getItemAsync(key, options),
  setItemAsync: (key: string, value: string) => SecureStore.setItemAsync(key, value, options),
};

export async function clearSession() {
  // A missing base key makes all chunk/recovery values unreadable to expoClient.
  // Reserve the exhaustive wipe for install/server changes, not every sign-out.
  await Promise.all(['realti_cookie', 'realti_session_data'].map(key => SecureStore.deleteItemAsync(key, options)));
}

async function wipeInstall() {
  // @better-auth/expo 1.7.7 uses at most 100 chunks, with legacy keys and two
  // recovery slots. Delete every possible key, including interrupted writes.
  const keys = ['realti_cookie', 'realti_session_data'].flatMap(key => [
    key,
    ...Array.from({ length: 100 }, (_, i) => [`${key}.${i}`, `${key}.0.${i}`, `${key}.1.${i}`]).flat(),
  ]);
  await Promise.all(keys.map(key => SecureStore.deleteItemAsync(key, options)));
}

export async function initializeInstall(origin: string) {
  if (Settings.get('realti.installServer') === origin) return;
  await wipeInstall();
  await SecureStore.deleteItemAsync('realti.passkeyOffer', options);
  // UserDefaults is removed at uninstall; Keychain is not. Write only after the
  // wipe succeeds so a locked Keychain cannot resurrect an old session later.
  Settings.set({ 'realti.installServer': origin });
}
