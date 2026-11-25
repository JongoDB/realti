import { randomBytes } from 'node:crypto';
import { chmod, lstat, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Create throwaway credentials through the caller's logged command boundary. Never install trust. */
export async function createSmokeCA(command, { parentDirectory } = {}) {
  if (parentDirectory !== undefined) {
    const parent = await lstat(parentDirectory);
    if (!parent.isDirectory() || parent.isSymbolicLink() || parent.uid !== process.getuid() || (parent.mode & 0o777) !== 0o700) {
      throw new Error('Smoke CA parent must be a private owned directory without symlinks');
    }
  }
  const directory = await mkdtemp(join(parentDirectory ?? tmpdir(), 'realti-smoke-ca-'));
  const remove = () => rm(directory, { recursive: true, force: true });
  const caPath = join(directory, 'ca.pem');
  const caKeyPath = join(directory, 'ca-key.pem');
  const keyPath = join(directory, 'localhost-key.pem');
  const certPath = join(directory, 'localhost.pem');
  const requestPath = join(directory, 'localhost.csr');
  const configPath = join(directory, 'openssl.cnf');
  try {
    await chmod(directory, 0o700);
    // Pre-create outputs privately, including public certificates and the CSR.
    for (const path of [caPath, caKeyPath, keyPath, certPath, requestPath]) {
      await writeFile(path, '', { mode: 0o600 });
    }
    await writeFile(configPath, `[req]
distinguished_name = subject
[subject]
[ca_extensions]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
[server_extensions]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:localhost,IP:127.0.0.1
`, { mode: 0o600 });
    await command('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256',
      '-days', '1', '-subj', '/CN=Realti smoke ephemeral CA', '-config', configPath,
      '-extensions', 'ca_extensions', '-keyout', caKeyPath, '-out', caPath]);
    await command('/usr/bin/openssl', ['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256',
      '-subj', '/CN=localhost', '-config', configPath, '-keyout', keyPath, '-out', requestPath]);
    await command('/usr/bin/openssl', ['x509', '-req', '-sha256', '-days', '1', '-in', requestPath,
      '-CA', caPath, '-CAkey', caKeyPath, '-set_serial', `0x${randomBytes(16).toString('hex')}`,
      '-extfile', configPath, '-extensions', 'server_extensions', '-out', certPath]);
    return { directory, caPath, keyPath, certPath, remove };
  } catch (error) {
    await remove();
    throw error;
  }
}
