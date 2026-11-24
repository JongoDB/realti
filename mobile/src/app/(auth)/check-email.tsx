import { Redirect, useRouter } from 'expo-router';
import { useNativeAuth } from '../../auth/provider';
import { CheckEmailScreen } from '../../auth/screens';

export default function CheckEmail() {
  const { auth, session, state, email, setEmail } = useNativeAuth();
  const router = useRouter();
  if (!email) return <Redirect href="/(auth)/sign-in" />;
  if (state.status === 'signed-in') return <Redirect href="/" />;
  return <CheckEmailScreen email={email} resend={() => auth.requestEmail(email)}
    verifyCode={async code => { await auth.verifyCode(email, code); await session.authenticated(); router.replace('/'); }}
    differentEmail={() => { setEmail(''); router.replace('/(auth)/sign-in'); }} />;
}
