import * as Haptics from 'expo-haptics';
import { playHaptic } from './haptics';

jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn(), impactAsync: jest.fn(), notificationAsync: jest.fn(), ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' }, NotificationFeedbackType: { Success: 'success', Error: 'error' } }));
describe('docs/specs/native-apps.md', () => {
  it('maps exactly the five specified haptics to the system APIs', async () => {
    for (const kind of ['selection', 'light', 'medium', 'success', 'error'] as const) await playHaptic(kind);
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
    expect(jest.mocked(Haptics.impactAsync).mock.calls).toEqual([['light'], ['medium']]);
    expect(jest.mocked(Haptics.notificationAsync).mock.calls).toEqual([['success'], ['error']]);
  });
});
