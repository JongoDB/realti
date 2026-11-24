import { createContext, useContext, useState, useSyncExternalStore, type PropsWithChildren } from 'react';
import { Platform } from 'react-native';
import { Passkey } from 'react-native-passkey';
import { buildConfig } from '../config/build';
import { createNativeAuth, type NativeAuth } from './client';
import { SessionController } from './session';

type Context = {
  auth: NativeAuth; session: SessionController; passkeySupported: boolean;
  email: string; setEmail(email: string): void;
};
const AuthContext = createContext<Context | null>(null);
export function NativeAuthProvider({ children }: PropsWithChildren) {
  const [services] = useState(() => {
    const auth = createNativeAuth({ ...buildConfig, ios: String(Platform.Version) });
    return { auth, session: new SessionController(auth, buildConfig.serverOrigin), passkeySupported: Passkey.isSupported() };
  });
  const [email, setEmail] = useState('');
  return <AuthContext.Provider value={{ ...services, email, setEmail }}>{children}</AuthContext.Provider>;
}
export function useNativeAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('NativeAuthProvider is required');
  const state = useSyncExternalStore(context.session.subscribe, context.session.snapshot);
  return { ...context, state };
}
