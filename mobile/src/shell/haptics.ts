import * as Haptics from 'expo-haptics';
import type { HapticKind } from '../../../lib/native/bridge';

export async function playHaptic(kind: HapticKind): Promise<void> {
  try {
    switch (kind) {
      case 'selection': await Haptics.selectionAsync(); break;
      case 'light': await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); break;
      case 'medium': await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); break;
      case 'success': await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); break;
      case 'error': await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error); break;
    }
  } catch { /* System settings and unavailable hardware must never block an action. */ }
}
