import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serverConfig } from '../src/config/servers.ts';
import assertions from './gate-assertions.cjs';

const require = createRequire(import.meta.url);
const mobile = fileURLToPath(new URL('../', import.meta.url));
const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
for (const name of ['beta', 'production', 'local']) {
  const server = serverConfig(name, '3340');
  const output = execFileSync(process.execPath, [require.resolve('expo/bin/cli'), 'config', '--type', 'public', '--json'], {
    cwd: mobile, encoding: 'utf8',
    env: { ...process.env, REALTI_SERVER: name, REALTI_LOCAL_PORT: '3340', EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  assertions.assertConfig(JSON.parse(output), server, version);
  console.log(`Expo config verified: ${name} (${server.serverOrigin})`);
}
