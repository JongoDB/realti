import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { serverConfig } from '../src/config/servers.ts';

const bundle = 'com.jongodb.realti';
const versionSchema = z.object({ appVersion: z.string(), appCommit: z.string(), nativeApi: z.number().int().nonnegative(), minAppBuild: z.number().int().nonnegative() });
const buildsSchema = z.object({ builds: z.array(z.object({ id: z.string().min(1), build: z.string().regex(/^\d+$/), version: z.string(), processingState: z.string() })) });
const bundleSchema = z.object({ data: z.array(z.object({ attributes: z.object({ identifier: z.string(), seedId: z.string().regex(/^[A-Z0-9]{10}$/) }) })) });
const appsSchema = z.object({ apps: z.array(z.object({ id: z.string().min(1), bundleId: z.string() })) });
const aasaSchema = z.object({ applinks: z.object({ details: z.array(z.object({ appIDs: z.array(z.string()) })) }), webcredentials: z.object({ apps: z.array(z.string()) }) });
export type ReleaseDependencies = {
  root: string;
  env: NodeJS.ProcessEnv;
  run(command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }): Promise<string>;
  fetch(url: string): Promise<{ status: number; json(): Promise<unknown> }>;
  sleep(ms: number): Promise<void>;
  now(): number;
};
export type Receipt = { version: string; build: number; server: string; commit: string; state: 'uploaded' | 'processing' | 'available' };
function inside(parent: string, child: string) {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path));
}
function privateOutput(root: string, requested: string) {
  const output = resolve(requested);
  if (inside(root, output)) throw new Error('Release output must be outside the repository');
  mkdirSync(output, { recursive: true, mode: 0o700 });
  const actual = realpathSync(output);
  if (inside(root, actual) || (statSync(actual).mode & 0o777) !== 0o700) throw new Error('Release output must be outside the repository with mode 0700');
  return actual;
}
export async function runRelease(request: { server: string; out: string }, deps: ReleaseDependencies): Promise<Receipt> {
  if (request.server !== 'beta' && request.server !== 'production') throw new Error('release:ios accepts only beta or production; local is refused');
  if (!deps.env.ASC_CONFIG?.trim()) throw new Error('ASC_CONFIG must be set; its contents are never read by this script');
  if (!deps.env.RELEASE_IOS_SH?.trim()) throw new Error('RELEASE_IOS_SH must name the release helper');
  const root = realpathSync(deps.root);
  const mobile = join(root, 'mobile');
  const env: NodeJS.ProcessEnv = { ...deps.env, REALTI_SERVER: request.server, EXPO_NO_TELEMETRY: '1' };
  Reflect.deleteProperty(env, 'NODE_USE_SYSTEM_CA'); Reflect.deleteProperty(env, 'NODE_ENV');
  const run = (command: string, args: string[], cwd = root) => deps.run(command, args, { cwd, env });
  if ((await run('git', ['status', '--porcelain', '--untracked-files=all'])).trim()) throw new Error('Release requires a clean tree');
  const head = (await run('git', ['rev-parse', 'HEAD'])).trim();
  if (!/^[a-f0-9]{40}$/.test(head)) throw new Error('Cannot establish release HEAD');
  const { version } = z.object({ version: z.string().regex(/^\d+\.\d+\.\d+$/) }).parse(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')));
  if ((await run('git', ['tag', '--list', `v${version}`])).trim() && (await run('git', ['rev-parse', `v${version}^{commit}`])).trim() !== head) throw new Error('The release version tag does not point at HEAD');
  const out = privateOutput(root, request.out);
  const server = serverConfig(request.server);
  async function json(url: string) {
    const response = await deps.fetch(url);
    if (response.status !== 200) throw new Error('Release verification endpoint must answer 200 JSON');
    return response.json();
  }
  const remote = versionSchema.parse(await json(`${server.serverOrigin}/api/version`));
  if (remote.appVersion !== version || remote.appCommit !== head.slice(0, 7)) throw new Error('The server version and commit must match release HEAD');
  if (remote.nativeApi < server.minNativeApi) throw new Error('The server nativeApi is below minNativeApi');
  const icon = await run('sips', ['-g', 'hasAlpha', '-g', 'pixelWidth', '-g', 'pixelHeight', join(mobile, 'assets/icon.png')]);
  if (!/hasAlpha:\s*no\b/.test(icon) || !/pixelWidth:\s*1024\b/.test(icon) || !/pixelHeight:\s*1024\b/.test(icon)) throw new Error('The 1024 px icon must have no alpha');

  // Only the helper consumes ASC_CONFIG. The path and its contents are neither read nor logged here.
  const asc = join(dirname(resolve(deps.env.RELEASE_IOS_SH)), 'asc.py');
  async function ask(command: string[], file: string) {
    const target = join(out, file);
    await run('python3', ['-I', asc, ...command, '--out', target]);
    return JSON.parse(readFileSync(target, 'utf8')) as unknown;
  }
  const records = bundleSchema.parse(await ask(['api', '--path', '/v1/bundleIds', '--param', `filter[identifier]=${bundle}`], 'bundle-id.json')).data;
  const matches = records.filter(row => row.attributes.identifier === bundle);
  if (matches.length !== 1) throw new Error('Expected one bundle ID record');
  const team = matches[0].attributes.seedId;
  const appID = `${team}.${bundle}`;
  for (const url of [`${server.serverOrigin}/.well-known/apple-app-site-association`, `https://app-site-association.cdn-apple.com/a/v1/${new URL(server.serverOrigin).host}`]) {
    const aasa = aasaSchema.parse(await json(url));
    if (!aasa.applinks.details.some(detail => detail.appIDs.includes(appID)) || !aasa.webcredentials.apps.includes(appID)) throw new Error('Both AASA copies must list the app under applinks and webcredentials');
  }
  const apps = appsSchema.parse(await ask(['app', '--bundle-id', bundle], 'app.json')).apps.filter(app => app.bundleId === bundle);
  if (apps.length !== 1) throw new Error('Expected one App Store Connect app record');
  const app = apps[0].id;
  const previous = buildsSchema.parse(await ask(['builds', '--app-id', app], 'previous-builds.json')).builds;
  const build = previous.reduce((max, row) => Math.max(max, Number(row.build)), 0) + 1;
  if (!Number.isSafeInteger(build) || build > 2_100_000_000) throw new Error('Invalid next app build number');
  if (remote.minAppBuild > build) throw new Error('The next build is below the server minAppBuild');
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
  const section = changelog.match(new RegExp(`^## v${version.replaceAll('.', '\\.')}[^\\n]*\\n[\\s\\S]*?(?=^## v|$(?![\\s\\S]))`, 'm'))?.[0];
  if (!section) throw new Error('The release changelog section is missing');
  const notes = Array.from(`Server: ${request.server}.\n\n${section.trim()}`).slice(0, 4000).join('');
  const notesFile = join(out, 'what-to-test.txt'); writeFileSync(notesFile, notes, { mode: 0o600 });
  const buildEnv = { ...env, REALTI_BUILD_NUMBER: String(build), APPLE_TEAM_ID: team };
  await deps.run('npx', ['expo', 'prebuild', '--platform', 'ios', '--clean'], { cwd: mobile, env: buildEnv });
  // A long prebuild must not turn a previously verified commit into a different upload.
  if ((await run('git', ['rev-parse', 'HEAD'])).trim() !== head || (await run('git', ['status', '--porcelain', '--untracked-files=all'])).trim()) throw new Error('Release HEAD or tree changed during prebuild');
  await deps.run(deps.env.RELEASE_IOS_SH, ['--workspace', join(mobile, 'ios/Realti.xcworkspace'), '--scheme', 'Realti', '--team', team, '--bundle-id', bundle, '--build-number', String(build), '--out', out, '--upload', '--no-device'], { cwd: root, env: buildEnv });
  const receipt: Receipt = { version, build, server: request.server, commit: head, state: 'uploaded' };
  const save = () => writeFileSync(join(out, 'release-receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
  save();
  const deadline = deps.now() + 45 * 60_000;
  while (true) {
    const rows = buildsSchema.parse(await ask(['builds', '--app-id', app, '--version', version, '--build', String(build)], 'processing.json')).builds;
    const uploaded = rows.find(row => row.version === version && row.build === String(build));
    if (uploaded?.processingState === 'VALID') {
      await ask(['whats-new', '--build-id', uploaded.id, '--locale', 'en-US', '--text-file', notesFile, '--yes'], 'what-to-test.json');
      receipt.state = 'available'; save(); return receipt;
    }
    if (uploaded) { receipt.state = 'processing'; save(); }
    if (uploaded && ['FAILED', 'INVALID'].includes(uploaded.processingState)) throw new Error('Apple rejected build processing; see the private processing.json');
    const remaining = deadline - deps.now();
    if (remaining <= 0) return receipt;
    await deps.sleep(Math.min(2 * 60_000, remaining));
  }
}

export function execute(command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }): Promise<string> {
  return new Promise((resolveOutput, reject) => {
    execFile(command, args, { ...options, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(new Error(`${basename(command)} failed; inspect the private release output`));
      else resolveOutput(stdout);
    });
  });
}
async function main() {
  const { values } = parseArgs({ options: { server: { type: 'string' }, out: { type: 'string' } }, strict: true });
  if (!values.server || !values.out) throw new Error('Usage: release:ios --server beta|production --out <private directory>');
  const env = { ...process.env }; Reflect.deleteProperty(env, 'NODE_USE_SYSTEM_CA'); Reflect.deleteProperty(env, 'NODE_ENV');
  const root = (await execute('git', ['rev-parse', '--show-toplevel'], { cwd: process.cwd(), env })).trim();
  const receipt = await runRelease({ server: values.server, out: values.out }, {
    root, env, run: execute,
    fetch: url => fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) }),
    now: Date.now, sleep: ms => new Promise(resolveWait => setTimeout(resolveWait, ms)),
  });
  console.log(JSON.stringify(receipt));
}
if (basename(process.argv[1] ?? '') === 'release-ios.ts') void main().catch(error => { console.error(error instanceof Error ? error.message : 'Release failed'); process.exitCode = 1; });
