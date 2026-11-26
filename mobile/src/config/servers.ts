export const serverOrigins = {
  beta: 'https://realti-beta.jondevs.com',
  production: 'https://realti.jondevs.com',
} as const;
export type ServerName = keyof typeof serverOrigins | 'local';
export const minNativeApi = 2;

export function smokeCollectorOrigin(port: string | undefined): string {
  if (!port || !/^55\d{3}$/.test(port)) throw new Error('Local smoke CSP collector requires a port in 55000–55999');
  return `http://localhost:${port}`;
}

export function serverConfig(name = 'beta', port = '3340', scheme = 'http') {
  if (name === 'local') {
    if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('Invalid local server port');
    if (scheme !== 'http' && scheme !== 'https') throw new Error('Invalid local server scheme');
    return { server: 'local' as const, serverOrigin: `${scheme}://localhost:${port}`, minNativeApi };
  }
  if (name !== 'beta' && name !== 'production') throw new Error('REALTI_SERVER must be beta, production or local');
  return { server: name, serverOrigin: serverOrigins[name], minNativeApi };
}
