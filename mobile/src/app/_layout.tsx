import { Stack } from 'expo-router';
import { StatusBar } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { NativeAuthProvider } from '../auth/provider';
import { theme } from '../theme';

export default function Layout() {
  return <SafeAreaProvider>
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: theme.colors.ground }}>
      <StatusBar barStyle="dark-content" />
      <NativeAuthProvider>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.ground }, gestureEnabled: false }} />
      </NativeAuthProvider>
    </SafeAreaView>
  </SafeAreaProvider>;
}
