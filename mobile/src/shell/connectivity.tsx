import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import * as Network from 'expo-network';
import { View } from 'react-native';
import { ErrorView } from './errors';

const OfflineContext = createContext(false);
export function useOffline() { return useContext(OfflineContext); }

export function ConnectionBoundary({ children, retry }: PropsWithChildren<{ retry(): void }>) {
  const [offline, setOffline] = useState(false);
  const wasOffline = useRef(false);
  const check = useRef(() => {});
  useEffect(() => {
    let active = true; let revision = 0;
    function update(state: Network.NetworkState) {
      if (!active) return;
      const disconnected = state.isConnected === false || state.isInternetReachable === false;
      if (wasOffline.current && !disconnected) retry();
      wasOffline.current = disconnected;
      setOffline(disconnected);
    }
    check.current = () => {
      const requestedAt = ++revision;
      void Network.getNetworkStateAsync().then(state => { if (requestedAt === revision) update(state); }).catch(() => {});
    };
    const subscription = Network.addNetworkStateListener(state => { ++revision; update(state); });
    check.current();
    return () => { active = false; subscription.remove(); };
  }, [retry]);
  // Expo Router's root navigator must stay mounted, including while offline.
  return <OfflineContext.Provider value={offline}><View style={{ flex: 1 }}>
    <View style={{ flex: 1, display: offline ? 'none' : 'flex' }}>{children}</View>
    {offline && <ErrorView kind="offline" action={() => check.current()} />}
  </View></OfflineContext.Provider>;
}
