import { useRef, useState } from 'react';
import { Modal, Text, TextInput } from 'react-native';
import { homeCopy } from '../../../lib/copy';
import { accountCopy, signInCopy } from '../../../lib/copy/rest';
import { fallbackErrorMessage } from '../../../lib/errors';
import { theme } from '../theme';
import { Button, ErrorText, Frame } from './screens';
import { SignInFailure } from './session';
import { useOffline } from '../shell/connectivity';

export function ConfirmPasskeySheet({ email, send, verify, close }: {
  email: string; send(): Promise<void>; verify(code: string): Promise<void>; close(): void;
}) {
  const offline = useOffline();
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'send' | 'verify' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  async function run(kind: 'send' | 'verify', value = code) {
    if (pending.current) return;
    pending.current = true; setBusy(kind); setError(null);
    try {
      if (kind === 'send') { await send(); setSent(true); setCode(''); }
      else await verify(value);
    } catch (error) { setError(error instanceof SignInFailure ? error.message : fallbackErrorMessage); }
    finally { pending.current = false; setBusy(null); }
  }
  return <Modal testID="confirm-passkey-sheet" visible={!offline} presentationStyle="pageSheet" animationType="slide" onRequestClose={() => { if (!pending.current) close(); }}>
    <Frame title={accountCopy.passkeys.confirmTitle}>
      <Text style={{ color: theme.colors.muted, fontSize: 16 }}>{accountCopy.passkeys.confirmBody}</Text>
      {sent && <>
        <Text style={{ color: theme.colors.muted, fontSize: 16 }}>{signInCopy.checkBody(email)}</Text>
        <TextInput accessibilityLabel={signInCopy.code} textContentType="oneTimeCode" autoComplete="one-time-code" keyboardType="number-pad" autoFocus
          editable={!busy} value={code} onChangeText={value => {
            const digits = value.replace(/\D/g, '').slice(0, 6);
            setCode(digits); setError(null);
            if (digits.length === 6 && digits !== code) void run('verify', digits);
          }} style={{ minHeight: 52, padding: 14, color: theme.colors.ink, backgroundColor: theme.colors.surface, borderColor: theme.colors.line, borderWidth: 1, borderRadius: theme.controlRadius, fontSize: 24, letterSpacing: 6 }} />
        <Button label={signInCopy.codeSubmit} disabled={busy !== null || code.length !== 6} busy={busy === 'verify'} onPress={() => void run('verify')} />
      </>}
      <ErrorText value={error} />
      <Button label={accountCopy.passkeys.sendCode} secondary disabled={busy !== null} busy={busy === 'send'} onPress={() => void run('send')} />
      <Button label={homeCopy.cancel} secondary disabled={busy !== null} onPress={close} />
    </Frame>
  </Modal>;
}
