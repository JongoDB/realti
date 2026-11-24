import { Redirect, useRouter } from 'expo-router';
import { useNativeAuth } from '../../auth/provider';
import { SignInScreen } from '../../auth/screens';

export default function SignIn() {
  const { auth, session, state, setEmail, passkeySupported } = useNativeAuth();
  const router = useRouter();
  if (state.status === 'signed-in') return <Redirect href="/" />;
  return <SignInScreen requestEmail={auth.requestEmail} initialError={state.error} passkeySupported={passkeySupported}
    onSent={email => { setEmail(email); router.replace('/(auth)/check-email'); }}
    signInWithPasskey={async () => { if (await auth.signInWithPasskey()) { await session.authenticated(); router.replace('/'); } }} />;
}
