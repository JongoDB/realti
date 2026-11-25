import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const kind = 'realti-smoke-resources';
const udidPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const pidValid = pid => Number.isSafeInteger(pid) && pid > 1;
const startPattern = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2} \d{2}:\d{2}:\d{2} \d{4}$/;

function processStart(pid) {
  const result = spawnSync('/bin/ps', ['-p', String(pid), '-o', 'lstart='], {
    encoding: 'utf8', timeout: 2000, env: { LANG: 'C', LC_ALL: 'C' },
  });
  if (!result.error && result.status === 1 && !result.stdout.trim() && !result.stderr.trim()) return null;
  if (result.error || result.status !== 0) throw new Error('Cannot establish smoke process identity');
  return result.stdout;
}

function groupExists(pid) {
  try { process.kill(-pid, 0); return true; }
  catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

function identityStart(lookup, pid) {
  const value = lookup(pid);
  if (value === null) return null;
  const start = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!startPattern.test(start)) throw new Error('Cannot establish smoke process start time');
  return start;
}

function namespace(root, temporaryDirectory = tmpdir()) {
  const canonicalRoot = realpathSync(root);
  const hash = createHash('sha256').update(canonicalRoot).digest('hex').slice(0, 20);
  return { root: canonicalRoot, hash, prefix: `realti-smoke-${hash}-`, temporaryDirectory: realpathSync(temporaryDirectory) };
}

function simulatorName(scope, directory) {
  return `Realti smoke ${scope.hash} ${basename(directory).slice(scope.prefix.length)}`;
}

function privateTree(path) {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || stat.uid !== process.getuid()) return false;
  if (stat.isDirectory()) {
    return (stat.mode & 0o777) === 0o700 && readdirSync(path).every(name => privateTree(join(path, name)));
  }
  return stat.isFile() && stat.nlink === 1 && (stat.mode & 0o777) === 0o600;
}

const validIdentity = identity => identity && Object.keys(identity).sort().join(',') === 'pid,start' &&
  pidValid(identity.pid) && typeof identity.start === 'string' && startPattern.test(identity.start);

function ownedSnapshot(scope, directory) {
  try {
    const suffix = basename(directory).slice(scope.prefix.length);
    if (!basename(directory).startsWith(scope.prefix) || !/^[a-z\d]{6}$/i.test(suffix) || !privateTree(directory)) return null;
    const stat = lstatSync(directory);
    if (!stat.isDirectory()) return null;
    const raw = readFileSync(join(directory, 'owner.json'), 'utf8');
    const lease = JSON.parse(raw);
    if (Object.keys(lease).sort().join(',') !== 'kind,owner,processes,root,simulatorName,version' ||
      lease.kind !== kind || lease.version !== 1 || lease.root !== scope.root ||
      lease.simulatorName !== simulatorName(scope, directory) || !validIdentity(lease.owner) ||
      !Array.isArray(lease.processes) || !lease.processes.every(item => validIdentity(item) && item.pid !== lease.owner.pid) ||
      new Set(lease.processes.map(item => item.pid)).size !== lease.processes.length) return null;
    return { directory, lease, raw, ino: stat.ino, dev: stat.dev };
  } catch { return null; } // Unknown ownership, inaccessible files and symlinks are never recovery authority.
}

function unchanged(scope, snapshot) {
  const current = ownedSnapshot(scope, snapshot.directory);
  return current && current.ino === snapshot.ino && current.dev === snapshot.dev && current.raw === snapshot.raw;
}

function writeLease(directory, lease) {
  const staging = join(directory, `owner-${randomUUID()}.tmp`);
  try {
    writeFileSync(staging, `${JSON.stringify(lease)}\n`, { mode: 0o600, flag: 'wx' });
    renameSync(staging, join(directory, 'owner.json'));
  } finally { rmSync(staging, { force: true }); }
}

/** One private lease per run. Process hooks are synchronous so spawn/close cannot race lease writes. */
export function createSmokeResources(root, { temporaryDirectory, pid = process.pid, processStart: lookup = processStart, groupExists: probe = groupExists } = {}) {
  const scope = namespace(root, temporaryDirectory);
  if (!pidValid(pid)) throw new Error('Invalid smoke owner PID');
  const start = identityStart(lookup, pid);
  if (start === null) throw new Error('Cannot establish smoke owner identity');
  const directory = mkdtempSync(join(scope.temporaryDirectory, scope.prefix));
  const lease = { kind, version: 1, root: scope.root, simulatorName: simulatorName(scope, directory),
    owner: { pid, start }, processes: [] };
  try {
    chmodSync(directory, 0o700);
    writeLease(directory, lease);
  } catch (error) { rmSync(directory, { recursive: true, force: true }); throw error; }
  let snapshot = ownedSnapshot(scope, directory);
  let removed = false;
  const persist = () => {
    if (removed || !unchanged(scope, snapshot)) throw new Error('Smoke resource ownership changed');
    writeLease(directory, lease);
    snapshot = ownedSnapshot(scope, directory);
  };
  return {
    directory, simulatorName: lease.simulatorName,
    registerProcess(childPID) {
      if (!pidValid(childPID) || childPID === pid) throw new Error('Invalid detached smoke child PID');
      const childStart = identityStart(lookup, childPID);
      if (childStart === null) return false;
      lease.processes = lease.processes.filter(item => item.pid !== childPID);
      lease.processes.push({ pid: childPID, start: childStart });
      persist();
      return true;
    },
    forgetProcess(childPID) {
      if (!lease.processes.some(item => item.pid === childPID)) return false;
      // A leader's close event does not prove that its detached descendants have exited.
      if (probe(childPID)) return false;
      lease.processes = lease.processes.filter(item => item.pid !== childPID);
      persist();
      return true;
    },
    async remove() {
      if (removed) return;
      if (!unchanged(scope, snapshot)) throw new Error('Smoke resource ownership changed');
      if (lease.processes.some(item => probe(item.pid) || identityStart(lookup, item.pid) === item.start)) {
        throw new Error('Owned smoke process groups are still live; retain recovery ownership');
      }
      rmSync(directory, { recursive: true, force: true });
      removed = true;
    },
  };
}

async function stopOwnedGroup(record, io, stillStale) {
  const matches = () => identityStart(io.processStart, record.pid) === record.start;
  const exists = () => io.groupExists(record.pid);
  const unsafe = () => new Error('Owned smoke process group remains live without a matching leader; retaining recovery lease');
  const signal = name => {
    if (!stillStale() || !exists() || !matches()) return false;
    try { io.killGroup(record.pid, name); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
    return true;
  };
  if (!stillStale() || !exists()) return;
  if (!signal('SIGTERM')) {
    if (stillStale() && exists()) throw unsafe();
    return;
  }
  for (let attempt = 0; attempt < 100 && exists(); attempt++) {
    if (!stillStale()) return;
    await io.wait(100);
  }
  if (!stillStale() || !exists()) return;
  if (!signal('SIGKILL')) {
    if (stillStale() && exists()) throw unsafe();
    return;
  }
  for (let attempt = 0; attempt < 20 && exists(); attempt++) await io.wait(50);
  if (exists()) throw new Error('Owned smoke process group did not exit; retaining recovery lease');
}

/** Run before checking ports. No legacy prefix, unleased simulator, foreign worktree or live owner is swept. */
export async function sweepSmokeResources(root, command, overrides = {}) {
  const scope = namespace(root, overrides.temporaryDirectory);
  const io = { processStart, groupExists, killGroup: (pid, signal) => process.kill(-pid, signal),
    wait: milliseconds => new Promise(accept => setTimeout(accept, milliseconds)), ...overrides };
  const stale = snapshot => {
    try { return unchanged(scope, snapshot) && identityStart(io.processStart, snapshot.lease.owner.pid) !== snapshot.lease.owner.start; }
    catch { return false; }
  };
  const candidates = readdirSync(scope.temporaryDirectory)
    .filter(name => name.startsWith(scope.prefix))
    .map(name => ownedSnapshot(scope, join(scope.temporaryDirectory, name)))
    .filter(snapshot => snapshot && stale(snapshot));
  if (!candidates.length) return;
  // Stop recorded detached leaders first, allowing port checks to see their release.
  for (const snapshot of candidates) {
    for (const record of snapshot.lease.processes) await stopOwnedGroup(record, io, () => stale(snapshot));
  }
  const listing = JSON.parse(await command('xcrun', ['simctl', 'list', 'devices', '--json']));
  if (!listing || typeof listing.devices !== 'object' || Array.isArray(listing.devices) || !listing.devices ||
    !Object.values(listing.devices).every(Array.isArray)) throw new Error('Invalid simulator list during smoke recovery');
  const devices = Object.values(listing.devices).flat();
  runs: for (const snapshot of candidates) {
    if (!stale(snapshot)) continue;
    for (const device of devices) {
      if (device?.name !== snapshot.lease.simulatorName) continue;
      if (typeof device.udid !== 'string' || !udidPattern.test(device.udid)) throw new Error('Invalid owned smoke simulator UDID');
      if (!stale(snapshot)) continue runs;
      if (device.state === 'Booted') await command('xcrun', ['simctl', 'shutdown', device.udid]);
      if (!stale(snapshot)) continue runs;
      await command('xcrun', ['simctl', 'delete', device.udid]);
    }
    if (stale(snapshot)) rmSync(snapshot.directory, { recursive: true, force: true });
  }
}
