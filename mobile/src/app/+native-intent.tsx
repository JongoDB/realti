import { buildConfig } from '../config/build';
import { incomingPath } from '../shell/incoming-url';

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  const accepted = incomingPath(path, buildConfig.serverOrigin);
  return accepted === '/' ? '/' : `/?incoming=${encodeURIComponent(accepted)}`;
}
