import { useEffect, useRef, useState, type PropsWithChildren } from 'react';
import * as Network from 'expo-network';
import { View } from 'react-native';
import { ErrorView } from './errors';

export function ConnectionBoundary({ children, retry }: PropsWithChildren<{ retry(): void }>) {
  const [offline, setOffline] = useState(false);
  const wasOffline = useRef(false);
  const accept = useRef((_state: Network.NetworkState) => {});
  useEffect(() => {
    let active = true; let receivedEvent = false;
    function update(state: Network.NetworkState) {
      if (!active) return;
      const disconnected = state.isConnected === false || state.isInternetReachable === false;
      if (wasOffline.current && !disconnected) retry();
      wasOffline.current = disconnected;
      setOffline(disconnected);
    }
    accept.current = update;
    const subscription = Network.addNetworkStateListener(state => { receivedEvent = true; update(state); });
    void Network.getNetworkStateAsync().then(state => { if (!receivedEvent) update(state); }).catch(() => {});
    return () => { active = false; subscription.remove(); };
  }, [retry]);
  // Expo Router's root navigator must stay mounted, including while offline.
  return <View style={{ flex: 1 }}>
    <View style={{ flex: 1, display: offline ? 'none' : 'flex' }}>{children}</View>
    {offline && <ErrorView kind="offline" action={() => { void Network.getNetworkStateAsync().then(state => accept.current(state)).catch(() => {}); }} />}
  </View>;
}
