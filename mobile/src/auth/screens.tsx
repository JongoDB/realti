import { useRef, useState, type PropsWithChildren } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { signInCopy } from '../../../lib/copy/rest';
import { errorMessage, fallbackErrorMessage } from '../../../lib/errors';
import { theme } from '../theme';
import { SignInFailure } from './session';

function message(error: unknown) { return error instanceof SignInFailure ? error.message : fallbackErrorMessage; }
export function Frame({ title, children }: PropsWithChildren<{ title: string }>) {
  return <KeyboardAvoidingView style={styles.page} behavior="padding">
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
      <View style={styles.content}>
        <Text style={styles.wordmark} accessibilityLabel="Realti">realti</Text>
        <Text style={styles.title} accessibilityRole="header">{title}</Text>
        {children}
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
}
export function Button({ label, onPress, busy = false, disabled = false, secondary = false }: {
  label: string; onPress(): void; busy?: boolean; disabled?: boolean; secondary?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || disabled, busy }}
    disabled={busy || disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, secondary ? styles.secondary : styles.primary, (pressed || disabled || busy) && styles.dim]}>
    {busy && <ActivityIndicator color={secondary ? theme.colors.brand : theme.colors.surface} />}
    <Text style={[styles.buttonLabel, { color: secondary ? theme.colors.brand : theme.colors.surface }]}>{label}</Text>
  </Pressable>;
}
export function ErrorText({ value }: { value: string | null | undefined }) {
  return value ? <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>{value}</Text> : null;
}

export function SignInScreen({ requestEmail, onSent, passkeySupported, signInWithPasskey, initialError }: {
  requestEmail(email: string): Promise<void>; onSent(email: string): void;
  passkeySupported: boolean; signInWithPasskey(): Promise<void>; initialError?: string | null;
}) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [initialErrorDismissed, setInitialErrorDismissed] = useState(false);
  const [busy, setBusy] = useState<'email' | 'passkey' | null>(null);
  const pending = useRef(false);
  async function run(kind: 'email' | 'passkey') {
    if (pending.current) return;
    setInitialErrorDismissed(true);
    const normalized = email.trim();
    if (kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) { setError(errorMessage('validation')); return; }
    pending.current = true; setBusy(kind); setError(null);
    try {
      if (kind === 'email') { await requestEmail(normalized); onSent(normalized); }
      else await signInWithPasskey();
    } catch (error) { setError(message(error)); }
    finally { pending.current = false; setBusy(null); }
  }
  return <Frame title={signInCopy.title}>
    <Text style={styles.body}>{signInCopy.lede}</Text>
    <View style={styles.field}>
      <Text style={styles.label}>{signInCopy.email}</Text>
      <TextInput testID="sign-in-email" accessibilityLabel={signInCopy.email} style={styles.input} value={email} onChangeText={value => { setEmail(value); setError(null); setInitialErrorDismissed(true); }}
        placeholder={signInCopy.emailPlaceholder} placeholderTextColor={theme.colors.muted}
        textContentType="emailAddress" autoComplete="email" autoCapitalize="none" autoCorrect={false}
        keyboardType="email-address" returnKeyType="send" editable={!busy} onSubmitEditing={() => void run('email')} />
    </View>
    <ErrorText value={error ?? (initialErrorDismissed ? null : initialError)} />
    <Button label={signInCopy.submit} busy={busy === 'email'} disabled={busy !== null} onPress={() => void run('email')} />
    {passkeySupported && <>
      <View style={styles.divider}><View style={styles.line} /><Text style={styles.body}>{signInCopy.or}</Text><View style={styles.line} /></View>
      <Button label={signInCopy.passkey} secondary busy={busy === 'passkey'} disabled={busy !== null} onPress={() => void run('passkey')} />
    </>}
  </Frame>;
}

export function CheckEmailScreen({ email, verifyCode, resend, differentEmail }: {
  email: string; verifyCode(code: string): Promise<void>; resend(): Promise<void>; differentEmail(): void;
}) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState<'verify' | 'resend' | null>(null);
  const pending = useRef(false);
  async function run(kind: 'verify' | 'resend', value = code) {
    if (pending.current) return;
    if (kind === 'verify' && value.length !== 6) { setError(errorMessage('code_invalid')); return; }
    pending.current = true; setBusy(kind); setError(null); setSent(false);
    try {
      if (kind === 'verify') await verifyCode(value);
      else { await resend(); setCode(''); setSent(true); }
    } catch (error) { setError(message(error)); }
    finally { pending.current = false; setBusy(null); }
  }
  function change(value: string) {
    const digits = value.replace(/\D/g, '').slice(0, 6);
    setCode(digits); setError(null); setSent(false);
    if (digits.length === 6 && digits !== code) void run('verify', digits);
  }
  return <Frame title={signInCopy.checkTitle}>
    <Text style={styles.body}>{signInCopy.checkBody(email)}</Text>
    <Text style={styles.body}>{signInCopy.checkHint}</Text>
    <View style={styles.field}>
      <Text style={styles.label}>{signInCopy.code}</Text>
      <TextInput testID="sign-in-code" accessibilityLabel={signInCopy.code} style={[styles.input, styles.code]} value={code} onChangeText={change}
        textContentType="oneTimeCode" autoComplete="one-time-code" keyboardType="number-pad"
        editable={!busy} onSubmitEditing={() => void run('verify')} />
    </View>
    <ErrorText value={error} />
    {sent && <Text accessibilityLiveRegion="polite" style={styles.body}>{signInCopy.sentNew}</Text>}
    <Button label={signInCopy.codeSubmit} busy={busy === 'verify'} disabled={busy !== null} onPress={() => void run('verify')} />
    <Button label={signInCopy.sendNew} secondary busy={busy === 'resend'} disabled={busy !== null} onPress={() => void run('resend')} />
    <Button label={signInCopy.differentEmail} secondary disabled={busy !== null} onPress={differentEmail} />
  </Frame>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.colors.ground },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  content: { width: '100%', maxWidth: 440, alignSelf: 'center', gap: 20 },
  wordmark: { color: theme.colors.brand, fontSize: 30, fontWeight: '700', letterSpacing: -1 },
  title: { color: theme.colors.ink, fontSize: 30, fontWeight: '600' },
  body: { color: theme.colors.muted, fontSize: 16, lineHeight: 24 },
  label: { color: theme.colors.ink, fontSize: 16, fontWeight: '500' },
  field: { gap: 8 },
  input: { minHeight: 52, backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.controlRadius, padding: 14, color: theme.colors.ink, fontSize: 17 },
  code: { fontSize: 24, letterSpacing: 6 },
  button: { minHeight: 50, borderRadius: theme.controlRadius, padding: 14, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10, borderWidth: 1 },
  primary: { backgroundColor: theme.colors.brand, borderColor: theme.colors.brand },
  secondary: { backgroundColor: theme.colors.surface, borderColor: theme.colors.line },
  buttonLabel: { fontSize: 16, fontWeight: '600', textAlign: 'center' },
  dim: { opacity: 0.6 },
  error: { color: theme.colors['no-text'], fontSize: 16, lineHeight: 24 },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  line: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: theme.colors.line },
});
