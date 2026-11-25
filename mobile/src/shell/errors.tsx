import { Pressable, StyleSheet, Text, View } from 'react-native';
import { nativeShellCopy } from '../../../lib/copy/native';
import { theme } from '../theme';

export type ShellErrorKind = keyof typeof nativeShellCopy;
export class ShellFailure extends Error {
  constructor(readonly kind: ShellErrorKind) { super(nativeShellCopy[kind].title); }
}
export function ErrorView({ kind, action, back }: { kind: ShellErrorKind; action(): void; back?(): void }) {
  const copy = nativeShellCopy[kind];
  return <View style={styles.page}>
    <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
    <Text style={styles.body}>{copy.body}</Text>
    <Pressable accessibilityRole="button" onPress={action} style={styles.button}><Text style={styles.label}>{copy.button}</Text></Pressable>
    {kind === 'downloads' && back && <Pressable accessibilityRole="button" onPress={back} style={[styles.button, styles.secondary]}><Text style={[styles.label, { color: theme.colors.brand }]}>{nativeShellCopy.downloads.back}</Text></Pressable>}
  </View>;
}
const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: 'center', padding: 24, gap: 20, backgroundColor: theme.colors.ground },
  title: { fontSize: 28, fontWeight: '600', color: theme.colors.ink },
  body: { fontSize: 16, lineHeight: 24, color: theme.colors.muted },
  button: { minHeight: 50, padding: 14, backgroundColor: theme.colors.brand, borderRadius: theme.controlRadius, justifyContent: 'center', alignItems: 'center' },
  label: { fontSize: 16, fontWeight: '600', color: theme.colors.surface },
  secondary: { backgroundColor: theme.colors.surface, borderColor: theme.colors.line, borderWidth: 1 },
});
