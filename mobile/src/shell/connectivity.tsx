import { useEffect, useRef, useState, type PropsWithChildren } from 'react';
import * as Network from 'expo-network';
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
  if (offline) return <ErrorView kind="offline" action={() => { void Network.getNetworkStateAsync().then(state => accept.current(state)).catch(() => {}); }} />;
  return children;
}
