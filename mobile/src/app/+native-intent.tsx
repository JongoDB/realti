import { buildConfig } from '../config/build';
import { incomingPath } from '../shell/incoming-url';
import { handleSmokeCspFlushLink } from '../shell/smoke-csp-native';

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  // Expo Router 58's linking listener ignores an empty warm-link result. This
  // local smoke control never changes the route or the session's destination.
  if (handleSmokeCspFlushLink(path, initial)) return '';
  const accepted = incomingPath(path, buildConfig.serverOrigin);
  return accepted === '/' ? '/' : `/?incoming=${encodeURIComponent(accepted)}`;
}
