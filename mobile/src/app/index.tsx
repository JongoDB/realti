import { useEffect, useRef, useState } from 'react';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityIndicator, Alert, Linking, View } from 'react-native';
import { useNativeAuth } from '../auth/provider';
import { buildConfig } from '../config/build';
import { ShellWebView } from '../shell/web-view';
import { theme } from '../theme';
import { ErrorView } from '../shell/errors';
import { beginRegistration, confirmRegistration } from '../auth/passkeys';
import { ConfirmPasskeySheet } from '../auth/confirm-passkey';
import type { RegistrationIdentity } from '../auth/client';
import { accountCopy } from '../../../lib/copy/rest';
import { SessionExpired } from '../auth/session';

export default function Shell() {
  const { auth, session, state } = useNativeAuth();
  const [confirmation, setConfirmation] = useState<RegistrationIdentity | null>(null);
  const [refreshRequest, setRefreshRequest] = useState(0);
  const adding = useRef(false);
  const { incoming } = useLocalSearchParams<{ incoming?: string }>();
  const router = useRouter();
  useEffect(() => {
    if (typeof incoming === 'string') {
      void session.incoming(new URL(incoming, buildConfig.serverOrigin).href);
      router.setParams({ incoming: undefined });
    } else void session.start();
  }, [incoming, router, session]);
  async function addPasskey() {
    if (adding.current || confirmation) return;
    adding.current = true;
    try {
      const result = await beginRegistration(auth);
      if (result.kind === 'confirm') setConfirmation(result.identity);
      if (result.kind === 'added') setRefreshRequest(value => value + 1);
    } catch (error) {
      if (error instanceof SessionExpired) await session.unauthorized();
      else Alert.alert(accountCopy.offer.failed);
    }
    finally { adding.current = false; }
  }
  if (state.shellError) return <ErrorView kind={state.shellError} action={() => {
    if (state.shellError === 'appUpdate') void Linking.openURL('itms-beta://').catch(() => {});
    else if (state.shellError === 'signIn') void session.signInAgain();
    else void session.retry();
  }} />;
  if (state.status === 'loading') return <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color={theme.colors.brand} /></View>;
  if (state.status === 'signed-out' || !state.source) return <Redirect href="/(auth)/sign-in" />;
  return <><ShellWebView key={state.sourceGeneration} {...buildConfig} source={state.source} navigation={state.navigation} origin={buildConfig.serverOrigin}
    addPasskey={() => void addPasskey()} refreshRequest={refreshRequest}
    retryHandoff={session.retry}
    committed={source => { if ('headers' in source) session.pageCommitted(source); }}
    login={session.login} incoming={session.incoming} unauthorized={session.unauthorized}
    recordPage={path => session.recordPage(path)} />
    {confirmation && <ConfirmPasskeySheet email={confirmation.email} close={() => setConfirmation(null)}
      send={() => auth.requestEmail(confirmation.email)} verify={async code => {
        try {
          const added = await confirmRegistration(auth, session, confirmation, code);
          setConfirmation(null);
          if (added) setRefreshRequest(value => value + 1);
        } catch (error) {
          if (!(error instanceof SessionExpired)) throw error;
          setConfirmation(null);
          await session.unauthorized();
        }
      }} />}
  </>;
}
