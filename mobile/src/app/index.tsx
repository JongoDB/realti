import { useEffect } from 'react';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { useNativeAuth } from '../auth/provider';
import { buildConfig } from '../config/build';
import { ShellWebView } from '../shell/web-view';
import { theme } from '../theme';

export default function Shell() {
  const { session, state } = useNativeAuth();
  const { incoming } = useLocalSearchParams<{ incoming?: string }>();
  const router = useRouter();
  useEffect(() => {
    if (typeof incoming === 'string') {
      void session.incoming(new URL(incoming, buildConfig.serverOrigin).href);
      router.setParams({ incoming: undefined });
    } else void session.start();
  }, [incoming, router, session]);
  if (state.status === 'loading') return <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color={theme.colors.brand} /></View>;
  if (state.status === 'signed-out' || !state.source) return <Redirect href="/(auth)/sign-in" />;
  return <ShellWebView {...buildConfig} source={state.source} navigation={state.navigation} origin={buildConfig.serverOrigin}
    login={session.login} incoming={session.incoming} unauthorized={session.unauthorized}
    recordPage={path => session.recordPage(path)} />;
}
