import { Stack } from 'expo-router';
import { StatusBar } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { NativeAuthProvider, useNativeAuth } from '../auth/provider';
import { ConnectionBoundary } from '../shell/connectivity';
import { theme } from '../theme';

export default function Layout() {
  return <SafeAreaProvider>
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: theme.colors.ground }}>
      <StatusBar barStyle="dark-content" />
      <NativeAuthProvider>
        <ConnectedStack />
      </NativeAuthProvider>
    </SafeAreaView>
  </SafeAreaProvider>;
}

function ConnectedStack() {
  const { session } = useNativeAuth();
  return <ConnectionBoundary retry={session.retry}>
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.ground }, gestureEnabled: false }} />
  </ConnectionBoundary>;
}
