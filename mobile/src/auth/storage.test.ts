import * as SecureStore from 'expo-secure-store';
import { Settings } from 'react-native';
import { clearSession, initializeInstall, storage } from './storage';

jest.mock('react-native/Libraries/Settings/Settings', () => ({ __esModule: true, default: { get: jest.fn(), set: jest.fn() } }));
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 5,
  getItem: jest.fn(), setItem: jest.fn(),
  getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn(),
}));

describe('docs/specs/native-apps.md', () => {
  const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
  beforeEach(() => jest.clearAllMocks());

  it('clears only the two base keys on ordinary sign-out', async () => {
    await clearSession();
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledTimes(2);
  });

  it('still wipes orphaned recovery chunks once at install or server change', async () => {
    jest.mocked(Settings.get).mockReturnValue(undefined);
    await initializeInstall('https://realti-beta.jondevs.com');
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('realti_cookie.1.99', options);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('realti_session_data.99', options);
  });

  it('sets the device-only Keychain class on every sync and async SecureStore call', async () => {
    storage.getItem('realti_cookie');
    storage.setItem('realti_cookie', '{}');
    await storage.getItemAsync('realti_cookie');
    await storage.setItemAsync('realti_cookie', '{}');
    await clearSession();
    expect(SecureStore.getItem).toHaveBeenCalledWith('realti_cookie', options);
    expect(SecureStore.setItem).toHaveBeenCalledWith('realti_cookie', '{}', options);
    expect(SecureStore.getItemAsync).toHaveBeenCalledWith('realti_cookie', options);
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('realti_cookie', '{}', options);
    for (const call of jest.mocked(SecureStore.deleteItemAsync).mock.calls) expect(call[1]).toEqual(options);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('realti_cookie', options);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('realti_session_data', options);
  });

  it('wipes surviving cookies, cache and offer on first launch and when the server changes', async () => {
    jest.spyOn(Settings, 'get').mockReturnValue(undefined);
    const set = jest.spyOn(Settings, 'set').mockImplementation(() => {});
    await initializeInstall('https://realti-beta.jondevs.com');
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('realti.passkeyOffer', options);
    expect(set).toHaveBeenCalledWith({ 'realti.installServer': 'https://realti-beta.jondevs.com' });
    jest.mocked(Settings.get).mockReturnValue('https://realti-beta.jondevs.com');
    jest.clearAllMocks();
    await initializeInstall('https://realti-beta.jondevs.com');
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    await initializeInstall('https://realti.jondevs.com');
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('realti_cookie', options);
  });

  it('does not mark an install initialized if Keychain deletion fails', async () => {
    jest.mocked(Settings.get).mockReturnValue(undefined);
    jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('locked'));
    await expect(initializeInstall('https://realti-beta.jondevs.com')).rejects.toThrow('locked');
    expect(Settings.set).not.toHaveBeenCalled();
  });
});
