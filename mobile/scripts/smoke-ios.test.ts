import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const runner = pathToFileURL(resolve(__dirname, 'smoke-ios.mjs')).href;
const ownUDID = '11111111-2222-4333-8444-555555555555';
function minimalEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, NODE_ENV: 'test' };
  Reflect.deleteProperty(env, 'NODE_ENV');
  return env;
}

// Exercise the exported runner in Node (including its real evidence files), replacing only
// process/network boundaries. No simulator, build, socket, database or Apple service is used.
function smoke(env: Record<string, string | undefined> = {}, fail = '') {
  const root = mkdtempSync(join(tmpdir(), 'realti-smoke-test-'));
  const program = `
    import { runSmoke } from ${JSON.stringify(runner)};
    import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
    const events = [];
    const fail = ${JSON.stringify(fail)};
    let outcome;
    let caDirectory;
    let observeRequest;
    let currentFlow = '';
    let cspRecordSent = false;
    const caRemoved = () => caDirectory !== undefined && !existsSync(caDirectory);
    const controller = new AbortController();
    const record = (kind, command, args, options) => {
      events.push({kind, command, args, env: options?.env, cwd: options?.cwd});
      if (fail && args?.some(arg => arg.includes(fail))) throw new Error('fake failure: ' + fail);
    };
    try {
      outcome = await runSmoke({ root: ${JSON.stringify(root)}, env: ${JSON.stringify({ APPLE_TEAM_ID: 'TEAM123456', ...env })}, signal: controller.signal, io: {
        waitForLoad: async ({threshold,signal,onSample}) => {
          signal?.throwIfAborted(); events.push({kind:'load-wait',threshold});
          if (fail === 'load-wait') throw new Error('load did not settle');
          await onSample({load:40,stableMilliseconds:180000});
        },
        sweepResources: async () => {events.push({kind:'sweep'});},
        createResources: async () => {
          events.push({kind:'lease'});
          return {directory:${JSON.stringify(root)},simulatorName:'Owned smoke fixture',registerProcess(){},forgetProcess(){},
            remove:async()=>events.push({kind:'lease-removed'})};
        },
        createCA: async (command, {parentDirectory}) => {
          events.push({kind:'ca-parent',parentDirectory});
          caDirectory = mkdtempSync(${JSON.stringify(root + '/ca-')});
          for (const name of ['ca.pem', 'localhost.pem', 'localhost.key']) writeFileSync(caDirectory + '/' + name, 'fake fixture');
          events.push({kind:'ca-created'});
          return {directory:caDirectory, caPath:caDirectory+'/ca.pem', certPath:caDirectory+'/localhost.pem', keyPath:caDirectory+'/localhost.key',
            remove: async()=>{rmSync(caDirectory,{recursive:true,force:true});events.push({kind:'ca-removed'});}};
        },
        startTlsProxy: async ({port,upstream,onRequest}) => {
          observeRequest = onRequest;
          events.push({kind:'tls-start',port,upstream});
          if (fail === 'tls-start') throw new Error('TLS proxy failure');
          return {stop:async()=>events.push({kind:'tls-stop'})};
        },
        checkPorts: async ports => { events.push({kind:'ports', ports}); if (fail === 'ports') throw new Error('port occupied'); },
        serveFixture: async ({port,onCspReport}) => {
          events.push({kind:'fixture-listen', port});
          if (fail === 'fixturebusy' && port === 55001) throw Object.assign(new Error('bind race'), {code:'EADDRINUSE'});
          return {url:'http://127.0.0.1:'+port+'/source', stop:async()=>events.push({kind:'fixture-stop'}),
            waitForCspFlush:async checkpoint=>{
              events.push({kind:'csp-wait',checkpoint});
              if(fail === 'csp-flush-noack' && currentFlow === 'shell') throw new Error('CSP flush was not acknowledged');
              if(fail.startsWith('csp-violation') && currentFlow === 'shell' && !cspRecordSent) {
                cspRecordSent = true;
                onCspReport({type:'violation',instance:'fake-run',index:0,directive:'script-src-elem',blockedOrigin:'https://blocked.example'});
              }
              const report = {type:'checkpoint',instance:'fake-run',checkpoint,count:cspRecordSent?1:0,documents:fail==='csp-missing'?0:1,invalidReports:0};
              onCspReport(report);return report;
            }};
        },
        waitReady: async (url, child) => { events.push({kind:'ready', url}); if (fail === 'ready') throw new Error('harness exited'); },
        start: async (command, args, options) => {
          record('start',command,args,options);
          return {stop: async()=>events.push({kind:'harness-stop'})};
        },
        run: async (command,args,options) => {
          record('run',command,args,options);
          if (command === 'maestro' && args.at(-1)?.endsWith('.yaml')) currentFlow = args.at(-1).split('/').at(-1).replace('.yaml','');
          if (command === 'maestro' && currentFlow === 'shell' && fail === 'csp-violation-and-ui') throw new Error('synthetic UI failure');
          if (command === 'maestro' && args.includes('hierarchy')) return 'element_num,depth,attributes,parent_num\\n0,0,native-homes-scroll,-1';
          if (command === 'maestro' && args.some(arg => arg.endsWith('native-list-open.yaml'))) {
            observeRequest({method:'GET',kind:'homes-api'});
            if (fail !== 'missing-photo') observeRequest({method:'GET',kind:'photo'});
            if (fail === 'extra-document') observeRequest({method:'GET',kind:'homes-document'});
            if (fail === 'extra-api') observeRequest({method:'GET',kind:'homes-api'});
          }
          if (command === 'maestro' && args.some(arg => arg.endsWith('native-home-detail.yaml')) && fail === 'detail-reload') {
            observeRequest({method:'GET',kind:'document'});
          }
          if (command === 'maestro' && args.some(arg => arg.endsWith('scroll-top.yaml')) && fail.startsWith('scroll-extra-')) {
            const kind = { 'scroll-extra-api': 'homes-api', 'scroll-extra-photo': 'photo', 'scroll-extra-document': 'document', 'scroll-extra-rsc': 'homes-rsc' }[fail];
            observeRequest({method:'GET',kind});
          }
          if (command === 'xcodebuild' && args.includes('-showBuildSettings')) return JSON.stringify([{target:'Realti',buildSettings:{
            PLATFORM_NAME: 'iphonesimulator',
            SDKROOT: fail === 'bad-sdk' ? '/SDKs/iPhoneOS27.0.sdk' : '/SDKs/iPhoneSimulator27.0.sdk',
            CODE_SIGN_IDENTITY: fail === 'bad-identity' ? 'Apple Development' : '-', CODE_SIGNING_ALLOWED:'YES', CODE_SIGN_STYLE:'Manual',
            DEVELOPMENT_TEAM: fail === 'bad-team' ? 'FORBIDDEN' : '', PROVISIONING_PROFILE_SPECIFIER: fail === 'bad-profile' ? 'FORBIDDEN' : '',
          }}]);
          if (command === 'xcrun' && args[0] === 'otool') {
            const xml = '<?xml version="1.0"?><plist version="1.0"><dict><key>application-identifier</key><string>TEAM123456.com.jongodb.realti</string><key>keychain-access-groups</key><array><string>TEAM123456.com.jongodb.realti</string></array></dict></plist>';
            const bytes = Buffer.from(xml);
            const words = [];
            for (let i = 0; i < bytes.length;) {
              const width = args[2] === 'arm64' && i + 4 <= bytes.length ? 4 : 1;
              const word = Buffer.from(bytes.subarray(i, i + width));
              words.push((width === 4 ? word.reverse() : word).toString('hex'));
              i += width;
            }
            return '00001000 ' + words.join(' ');
          }
          if (command === 'lsof' && fail === 'fixturebusy' && args.includes('-iTCP:55000')) return '123';
          if (args.includes('runtimes')) return JSON.stringify({runtimes:[{name:'iOS 27.0',version:'27.0',identifier:'ios27',isAvailable:true}]});
          if (args.includes('devicetypes')) return JSON.stringify({devicetypes:[{name:'iPhone 17',identifier:'iphone17'}]});
          if (args.includes('create')) {
            if (fail === 'abort-create') controller.abort(new Error('interrupted create'));
            options.signal?.throwIfAborted();
            return '${ownUDID}';
          }
          return '';
        },
      }});
      console.log(JSON.stringify({outcome,events,caRemoved:caRemoved()}));
    } catch(error) { console.log(JSON.stringify({error:error.message,events,caRemoved:caRemoved()})); }
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', program], {
    encoding: 'utf8', env: minimalEnv(),
  });
  try {
    expect(result.status).toBe(0);
    const evidenceRoot = join(root, '.smoke-evidence');
    const directory = existsSync(evidenceRoot) ? readdirSync(evidenceRoot)[0] : undefined;
    const counts = directory && join(evidenceRoot, directory, 'request-counts.json');
    const scrollTop = directory && join(evidenceRoot, directory, 'scroll-top-request-counts.json');
    const hierarchy = directory && join(evidenceRoot, directory, 'native-list-hierarchy.csv');
    const csp = directory && join(evidenceRoot, directory, 'csp-violations.json');
    return { ...JSON.parse(result.stdout.trim()), root,
      cspViolations: csp && existsSync(csp) ? JSON.parse(readFileSync(csp, 'utf8')) : undefined,
      hierarchy: hierarchy && existsSync(hierarchy) ? readFileSync(hierarchy, 'utf8') : undefined,
      requestCounts: counts && existsSync(counts) ? JSON.parse(readFileSync(counts, 'utf8')) : {},
      scrollTopComparison: scrollTop && existsSync(scrollTop) ? JSON.parse(readFileSync(scrollTop, 'utf8')) : undefined,
      receipt: result.stdout.includes('"outcome"')
        ? JSON.parse(readFileSync(join(JSON.parse(result.stdout).outcome.evidence, 'receipt.json'), 'utf8')) : undefined };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

type Event = { kind: string; command?: string; args?: string[]; env?: Record<string, string>; cwd?: string };
const commands = (result: { events: Event[] }) => result.events.filter(event => event.kind === 'run');
const yaml = createRequire(__filename)('js-yaml') as { loadAll(source: string): unknown[] };
type Step = Record<string, unknown>;
function tapId(step: Step) {
  const tap = step.tapOn;
  return tap && typeof tap === 'object' && 'id' in tap ? tap.id : undefined;
}
function flow(name: string) {
  const [header, steps] = yaml.loadAll(readFileSync(resolve(__dirname, '../smoke', `${name}.yaml`), 'utf8'));
  expect(header).toMatchObject({ appId: 'com.jongodb.realti' });
  return steps as Step[];
}

describe('docs/specs/native-apps.md — row 100b3 smoke runner', () => {
  it('accepts the first iOS control-link confirmation before waiting for its acknowledgment', () => {
    const calls = commands(smoke());
    const controls = calls.filter(call => call.command === 'xcrun' && call.args?.includes('openurl') && call.args.at(-1)?.startsWith('realti://smoke-csp/flush?'));
    const confirmations = calls.filter(call => call.command === 'maestro' && call.args?.at(-1)?.endsWith('csp-confirmation.yaml'));
    expect(confirmations).toHaveLength(1);
    expect(calls.indexOf(confirmations[0])).toBe(calls.indexOf(controls[0]) + 1);
    expect(calls.indexOf(confirmations[0])).toBeLessThan(calls.indexOf(controls[1]));
  });
  it('scopes the Open button to the exact iOS Realti confirmation, without optional taps', () => {
    expect(flow('csp-confirmation')).toEqual([{runFlow:{
      when:{visible:{text:'Open in “Realti”\\?'}},
      commands:[{tapOn:{text:'^Open$'}},{assertNotVisible:{text:'Open in “Realti”\\?'}}],
    }}]);
  });
  it('a failed CSP flush after readiness cannot pass the smoke', () => {
    expect(smoke({}, 'csp-flush-noack').error).toContain('CSP flush');
  });
  it('a recorded web-view CSP violation fails the run', () => {
    const result = smoke({}, 'csp-violation');
    expect(result.error).toContain('web-view CSP violation');
    expect(result.cspViolations).toEqual([{directive:'script-src-elem',blockedOrigin:'https://blocked.example'}]);
    expect(JSON.stringify(result.cspViolations)).not.toContain('PRIVATE_CSP_CANARY');
    expect(result.caRemoved).toBe(true);
  });

  it('flushes captured violations even when a UI assertion already failed', () => {
    const result = smoke({}, 'csp-violation-and-ui');
    expect(result.error).toContain('web-view CSP violation');
    expect(result.cspViolations).toEqual([{directive:'script-src-elem',blockedOrigin:'https://blocked.example'}]);
  });
  it('refuses a smoke run without evidence that the web-view recorder started', () => {
    expect(smoke({}, 'csp-missing').error).toContain('CSP recorder did not start');
  });
  it('writes an empty violation list for a clean, observed web view', () => {
    const result = smoke();
    expect(result.error).toBeUndefined();
    expect(result.cspViolations).toEqual([]);
  });
  it('warms and verifies the build before waiting for load, outside subprocess timers and before harness or UI setup', () => {
    const result = smoke({REALTI_SMOKE_LOAD_WAIT:'60'});
    expect(result.error).toBeUndefined();
    const calls = result.events as Event[];
    const build = calls.findIndex(call => call.command === 'xcodebuild' && call.args?.includes('build'));
    const entitlements = calls.findIndex(call => call.command === 'xcrun' && call.args?.includes('otool'));
    const load = calls.findIndex(call => call.kind === 'load-wait');
    const install = calls.findIndex(call => call.command === 'xcrun' && call.args?.includes('install'));
    const harness = calls.findIndex(call => call.kind === 'start');
    const ui = calls.findIndex(call => call.command === 'maestro');
    expect(build).toBeGreaterThan(-1);
    expect(entitlements).toBeGreaterThan(build);
    expect(load).toBeGreaterThan(entitlements);
    expect(calls[load]).toMatchObject({kind:'load-wait',threshold:60});
    expect(install).toBeGreaterThan(load);
    expect(harness).toBeGreaterThan(load);
    expect(ui).toBeGreaterThan(load);
  });
  it('cleans its simulator and CA when the post-build load wait expires without starting the harness or UI', () => {
    const result = smoke({REALTI_SMOKE_LOAD_WAIT:'60'}, 'load-wait');
    expect(result.error).toContain('load did not settle');
    expect(result.caRemoved).toBe(true);
    const calls = result.events as Event[];
    expect(calls.some(call => call.kind === 'start' || call.command === 'maestro')).toBe(false);
    expect(calls).toContainEqual(expect.objectContaining({command:'xcrun',args:['simctl','delete',ownUDID]}));
  });
  it('keeps the load wait off by default', () => {
    const result = smoke();
    expect(result.error).toBeUndefined();
    expect(result.events.some((event:Event) => event.kind === 'load-wait')).toBe(false);
  });
  it('passes the configured threshold to the load reader', () => {
    const result=smoke({REALTI_SMOKE_LOAD_WAIT:'45.5'});
    expect(result.error).toBeUndefined();
    expect(result.events).toContainEqual({kind:'load-wait',threshold:45.5});
  });
  it('refuses an invalid opt-in load threshold before starting resources', () => {
    const result = smoke({REALTI_SMOKE_LOAD_WAIT:'NaN'});
    expect(result.error).toContain('REALTI_SMOKE_LOAD_WAIT');
    expect(result.events).toEqual([]);
  });
  it('saves the owned simulator native-list hierarchy for scroll-frame and tab-bar bounds inspection', () => {
    const result = smoke();
    expect(result.error).toBeUndefined();
    expect(result.hierarchy).toContain('native-homes-scroll');
    expect(commands(result)).toContainEqual(expect.objectContaining({ command: 'maestro', args: ['--device', ownUDID, 'hierarchy', '--compact', '--no-ansi'] }));
  });
  it('centers the removal menu inside the native list before tapping instead of trusting screen-only visibility', () => {
    const steps = flow('homes-list');
    const index = steps.findIndex(step => {
      const command = step.scrollUntilVisible as { element?: { text?: string } } | undefined;
      return command?.element?.text === 'More actions for Native removal home';
    });
    expect(index).toBeGreaterThanOrEqual(0);
    expect(steps[index]).toEqual({ scrollUntilVisible: { element: { text: 'More actions for Native removal home' }, direction: 'UP', centerElement: true } });
    expect(steps[index + 1]).toEqual({ tapOn: 'More actions for Native removal home' });
    expect(steps[index + 2]).toEqual({ tapOn: 'Remove home' });
    expect(steps).toContainEqual({ assertVisible: 'Remove Native removal home?' });
    expect(steps).toContainEqual({ assertNotVisible: 'Open home, Native removal home' });
  });
  it.each([
    ['homes-list', 'Yes, Smoke fixture home'],
    ['homes-list', 'More actions for Native removal home'],
    ['native-home-detail', 'Open home, Smoke fixture home'],
    ['shell', 'About your purchase'],
    ['shell', 'Source: US Census Geocoder'],
    ['shell', 'Record professional confirmation'],
    ['shell', 'Account'],
    ['shell', 'Your account, Bea'],
  ])('keeps the %s scroll-and-activate target %s away from clipped edges', (name, text) => {
    const targets: Record<string, unknown>[] = [];
    const visit = (value: unknown) => {
      if (!value || typeof value !== 'object') return;
      const item = value as Record<string, unknown>;
      const scroll = item.scrollUntilVisible as { element?: { text?: string } } | undefined;
      if (scroll?.element?.text === text) targets.push(scroll);
      Object.values(item).forEach(visit);
    };
    visit(flow(name));
    expect(targets.length).toBeGreaterThan(0);
    targets.forEach(target => expect(target).toMatchObject({ centerElement: true }));
  });

  it('builds a local ad-hoc simulator Release, seeds after requesting email, runs shell and unreachable, and deletes only its simulator', () => {
    const result = smoke({ DATABASE_URL: 'forbidden', ASC_CONFIG: 'forbidden', REALTI_SERVER: 'local' });
    expect(result.error).toBeUndefined();
    expect(result.events.slice(0,3).map((event: Event) => event.kind)).toEqual(['sweep','ports','lease']);
    expect(result.events.find((event: Event) => event.kind === 'ca-parent').parentDirectory).toBe(result.root);
    expect(result.events.filter((event: Event) => event.kind === 'lease-removed')).toHaveLength(1);
    const calls = commands(result);
    const build = calls.find(call => call.command === 'xcodebuild' && call.args?.includes('build'))!;
    expect(build.args).toEqual(expect.arrayContaining([
      '-configuration', 'Release', '-sdk', 'iphonesimulator',
      '-destination', `id=${ownUDID}`, 'CODE_SIGNING_ALLOWED=YES', 'CODE_SIGN_IDENTITY=-', 'CODE_SIGN_STYLE=Manual', 'DEVELOPMENT_TEAM=', 'PROVISIONING_PROFILE_SPECIFIER=',
    ]));
    expect(build.env).toMatchObject({ REALTI_SERVER: 'local', REALTI_LOCAL_PORT: '3340',
      E2E_APP_PORT: '3340', E2E_DB_PORT: '54360', EXPO_NO_TELEMETRY: '1', MAESTRO_CLI_NO_ANALYTICS: 'true', APPLE_TEAM_ID: 'TEAM123456', REALTI_SMOKE: '1' });
    const settings = calls.find(call => call.command === 'xcodebuild' && call.args?.includes('-showBuildSettings'))!;
    expect(settings.args!.slice(0, -2)).toEqual(build.args!.slice(0, -1));
    expect(settings.args!.slice(-2)).toEqual(['-showBuildSettings', '-json']);
    for (const invocation of calls.filter(call => call.command === 'xcodebuild')) {
      expect(invocation.args).not.toEqual(expect.arrayContaining([expect.stringMatching(/^-allowProvisioningUpdates|^-authenticationKey/)]));
      expect(invocation.args).not.toEqual(expect.arrayContaining([expect.stringMatching(/^DEVELOPMENT_TEAM=.+|^PROVISIONING_PROFILE[^=]*=.+/)]));
    }
    const section = calls.find(call => call.command === 'xcrun' && call.args?.[0] === 'otool');
    expect(section?.args).toEqual(['otool', '-arch', process.arch === 'arm64' ? 'arm64' : 'x86_64', '-X', '-s', '__TEXT', '__entitlements', expect.stringContaining('Release-iphonesimulator/Realti.app/Realti')]);
    expect(calls.some(call => call.command === 'codesign')).toBe(false);
    expect(result.receipt.entitlements).toMatchObject({ 'application-identifier': 'TEAM123456.com.jongodb.realti', 'keychain-access-groups': ['TEAM123456.com.jongodb.realti'] });
    expect(build.env).not.toHaveProperty('ASC_CONFIG');
    expect(build.env).not.toHaveProperty('DATABASE_URL');
    const harness = result.events.find((event: Event) => event.kind === 'start');
    expect(harness.args).toEqual([join(result.root, 'tests/ui/dev-server.mjs')]);
    expect(harness.env.E2E_NEXT).toBe('start');
    expect(harness.env.E2E).toBe('1');
    const flows = calls.filter(call => call.command === 'maestro' && call.args?.includes('test'));
    expect(flows.map(call => call.args!.at(-1)?.split('/').at(-1))).toEqual(['sign-in.yaml', 'csp-confirmation.yaml', 'complete-sign-in.yaml', 'native-list-open.yaml', 'scroll-top.yaml', 'native-home-detail.yaml', 'shell-pre-relaunch.yaml', 'shell.yaml', 'unreachable.yaml']);
    expect(flows.every(call => call.args!.includes(ownUDID))).toBe(true);
    const completeSignIn = flows.find(call => call.args?.at(-1)?.endsWith('complete-sign-in.yaml'))!;
    expect(completeSignIn.args).toEqual(expect.arrayContaining(['-e', expect.stringMatching(/^CODE=\d{6}$/)]));
    const request = calls.indexOf(flows[0]);
    const seed = calls.findIndex(call => call.args?.some(arg => arg.endsWith('seed-native-smoke.ts')) && call.args.includes('code'));
    expect(seed).toBeGreaterThan(request);
    expect(seed).toBeLessThan(calls.indexOf(completeSignIn));
    const seeds = calls.filter(call => call.args?.some(arg => arg.endsWith('seed-native-smoke.ts')));
    expect(seeds).toHaveLength(2);
    for (const seeded of seeds) {
      expect(seeded.args).toEqual(expect.arrayContaining(['--conditions=react-server', '--apply']));
      expect(seeded.env?.DATABASE_URL).toBe('postgresql://postgres:postgres@127.0.0.1:54360/postgres');
    }
    const unreachable = flows.find(call => call.args!.at(-1)?.endsWith('unreachable.yaml'))!;
    expect(result.events.findIndex((event: Event) => event.kind === 'harness-stop'))
      .toBeLessThan(result.events.indexOf(unreachable));
    expect(calls.filter(call => call.args?.includes('delete')).map(call => call.args))
      .toEqual([['simctl', 'delete', ownUDID]]);
    expect(calls.filter(call => call.args?.includes('create'))).toHaveLength(1);
    expect(result.receipt).toMatchObject({ status: 'passed', simulator: ownUDID });
    expect(result.outcome.evidence.startsWith(join(result.root, '.smoke-evidence/'))).toBe(true);
  });

  it.each([
    { REALTI_SERVER: 'beta' }, { APPLE_TEAM_ID: undefined }, { APPLE_TEAM_ID: 'bad-prefix' }, { E2E_APP_PORT: '443' }, { E2E_DB_PORT: 'nope' },
    { E2E_APP_PORT: '3341', REALTI_LOCAL_PORT: '3340' }, { E2E_DB_PORT: '3340' },
  ])('refuses unsafe or conflicting configuration before any command: %j', env => {
    const result = smoke(env);
    expect(result.error).toBeTruthy();
    expect(commands(result)).toEqual([]);
  });

  it('accepts matching explicit local ports', () => {
    const result = smoke({ REALTI_LOCAL_PORT: '3341', E2E_APP_PORT: '3341', E2E_DB_PORT: '54361' });
    expect(result.error).toBeUndefined();
    expect(result.events.find((event: Event) => event.kind === 'start').env).toMatchObject({
      E2E_APP_PORT: '3341', E2E_DB_PORT: '54361', REALTI_LOCAL_PORT: '3341',
    });
  });

  it('checks fixture ports with lsof in 55000–55999 and retries an occupied port and a bind race', () => {
    const result = smoke({}, 'fixturebusy');
    expect(result.error).toBeUndefined();
    expect(commands(result).filter(call => call.command === 'lsof').slice(0, 3).map(call => call.args)).toEqual([
      ['-nP', '-iTCP:55000', '-sTCP:LISTEN', '-t'],
      ['-nP', '-iTCP:55001', '-sTCP:LISTEN', '-t'],
      ['-nP', '-iTCP:55002', '-sTCP:LISTEN', '-t'],
    ]);
    expect(result.events.filter((event: Event) => event.kind === 'fixture-listen').map((event: {port:number}) => event.port)).toEqual([55001, 55002]);
  });

  it.each(['ports', 'ready', 'prebuild', 'shell.yaml', 'unreachable.yaml', 'abort-create'])('fails closed and cleans up after %s fails', failure => {
    const result = smoke({}, failure);
    expect(result.error).toBeTruthy();
    const calls = commands(result);
    const created = calls.some(call => call.args?.includes('create'));
    expect(calls.filter(call => call.args?.includes('delete')).map(call => call.args))
      .toEqual(created ? [['simctl', 'delete', ownUDID]] : []);
    if (result.events.some((event: Event) => event.kind === 'start')) {
      expect(result.events.filter((event: Event) => event.kind === 'harness-stop')).toHaveLength(1);
    }
    if (failure === 'shell.yaml') expect(calls.some(call => call.args?.some(arg => arg.endsWith('unreachable.yaml')))).toBe(false);
  });

  it('keeps all request counters unchanged while tapping the selected Homes tab', () => {
    const result = smoke();
    expect(result.error).toBeUndefined();
    expect(result.scrollTopComparison).toEqual({
      before: { 'GET homes-api': 1, 'GET photo': 1 },
      after: { 'GET homes-api': 1, 'GET photo': 1 },
      newRequests: { api: 0, photo: 0, document: 0, rsc: 0, other: 0 },
      unchanged: true,
    });
    const scroll = flow('scroll-top');
    expect(scroll).toContainEqual({ assertVisible: { id: 'native-tab-homes', selected: true } });
    expect(scroll).toContainEqual({ tapOn: { id: 'native-tab-homes' } });
    expect(scroll).toContainEqual({ assertVisible: 'People' });
    expect(scroll.filter(step => step.tapOn)).toHaveLength(1);
  });

  it.each(['api', 'photo', 'document', 'rsc'])('rejects a scroll-to-top tap that adds %s requests and still cleans owned resources', kind => {
    const result = smoke({}, `scroll-extra-${kind}`);
    expect(result.error).toContain('Current-tab scroll-to-top made another request');
    expect(result.scrollTopComparison.unchanged).toBe(false);
    expect(result.scrollTopComparison.newRequests[kind]).toBe(1);
    expect(result.caRemoved).toBe(true);
    const calls = commands(result);
    expect(calls.filter(call => call.args?.includes('delete')).map(call => call.args)).toEqual([['simctl', 'delete', ownUDID]]);
    expect(calls.some(call => call.command === 'maestro' && call.args?.some(arg => arg.endsWith('shell.yaml')))).toBe(false);
  });

  it('opens the home through the retained router without reloading a document', () => {
    const result = smoke();
    expect(result.error).toBeUndefined();
    expect(result.requestCounts['native-home-detail']).toEqual({});
    const detail = flow('native-home-detail');
    expect(detail).toContainEqual({ assertNotVisible: 'What the household needs. Every home is scored against these rules.' });
    expect(detail).toContainEqual({ tapOn: 'Open home, Smoke fixture home' });
    expect(detail).toContainEqual({ extendedWaitUntil: { visible: 'Share', timeout: 15000 } });
  });

  it('rejects a retained-document reload while opening a home and cleans owned resources', () => {
    const result = smoke({}, 'detail-reload');
    expect(result.error).toContain('Native home detail reloaded a document');
    expect(result.requestCounts['native-home-detail']).toEqual({ 'GET document': 1 });
    expect(result.caRemoved).toBe(true);
    expect(commands(result).filter(call => call.args?.includes('delete')).map(call => call.args)).toEqual([['simctl', 'delete', ownUDID]]);
    expect(commands(result).some(call => call.command === 'maestro' && call.args?.some(arg => arg.endsWith('shell.yaml')))).toBe(false);
  });

  it.each(['extra-document', 'extra-api', 'missing-photo'])('fails the native first-open request budget and still cleans owned resources for %s', reason => {
    const result = smoke({}, reason);
    expect(result.error).toContain('Native list exceeded its one API / one photo / zero document request budget');
    expect(result.caRemoved).toBe(true);
    expect(commands(result).filter(call => call.args?.includes('delete')).map(call => call.args)).toEqual([['simctl', 'delete', ownUDID]]);
    expect(JSON.stringify(result.requestCounts)).not.toMatch(/Cookie|Authorization|token|localhost|https?:/i);
  });

  it('runs a passkey/email prelude, two same-fragment link taps with native chrome assertions, and an unreachable check', () => {
    const prelude = flow('sign-in');
    expect(prelude).toContainEqual({ assertVisible: 'Sign in with a passkey' });
    expect(prelude).toContainEqual({ tapOn: { id: 'sign-in-email' } });
    expect(prelude).toContainEqual({ assertVisible: '${EMAIL}' });
    expect(prelude).toContainEqual({ pressKey: 'Enter' });
    expect(prelude).not.toContainEqual('hideKeyboard');
    expect(prelude).not.toContainEqual({ tapOn: 'Email me a sign-in link' });
    const shell = flow('shell');
    const completion = flow('complete-sign-in');
    expect(completion).toContainEqual({ tapOn: { id: 'sign-in-code' } });
    expect(completion).toContainEqual({ inputText: '${CODE}' });
    expect(completion).toContainEqual({ assertVisible: { id: 'native-homes-list' } });
    const relaunch = shell.findIndex(step => step.launchApp);
    expect(relaunch).toBeGreaterThan(0);
    expect(shell[relaunch]).toEqual({ launchApp: { clearState: false } });
    expect(shell.slice(relaunch + 1)).toContainEqual({ extendedWaitUntil: { visible: { id: 'native-tab-bar' }, timeout: 30000 } });
    const repeated = shell.find(step => typeof step === 'object' && step.repeat)!.repeat as { times: number; commands: Step[] };
    expect(repeated.times).toBe(2);
    expect(repeated.commands).toContainEqual({ tapOn: { text: 'Record professional confirmation', index: 0 } });
    const tap = repeated.commands.findIndex(step => step.tapOn);
    expect(repeated.commands.slice(tap + 1)).toContainEqual({ assertVisible: { id: 'native-tab-bar' } });
    expect(shell).toContainEqual({ assertVisible: 'Realti smoke source' });
    expect(shell).toContainEqual({ tapOn: 'Sign out' });
    expect(flow('unreachable')).toContainEqual({ assertVisible: "Couldn't reach Realti" });
  });

  it('opens Search settings from the visible web People header before the intake proof', () => {
    const shell = flow('shell');
    const people = shell.findIndex(step => step.takeScreenshot === 'people-header');
    expect(people).toBeGreaterThan(0);
    expect(shell[people + 1]).toEqual({ tapOn: 'Your account, Bea' });
    expect(shell[people + 2]).toEqual({ tapOn: 'Search settings' });
    expect(shell.slice(people + 3)).toContainEqual({ extendedWaitUntil: { visible: 'Saved home', timeout: 15000 } });
  });

  it('opens Plan through its native tab and People through the header after the Brief back-gesture proof', () => {
    const shell = flow('shell');
    const plan = shell.findIndex(step => tapId(step) === 'native-tab-plan');
    const brief = shell.findIndex(step => tapId(step) === 'native-tab-brief');
    const gesture = shell.findIndex(step => step.swipe);
    const people = shell.findIndex(step => step.tapOn === 'People');
    expect(plan).toBeGreaterThan(0);
    expect(brief).toBeGreaterThan(plan);
    expect(gesture).toBeGreaterThan(brief);
    expect(people).toBeGreaterThan(gesture);
    expect(shell.slice(plan, brief)).toContainEqual({ assertVisible: { id: 'native-tab-plan', selected: true } });
    expect(shell.slice(plan, brief)).toContainEqual({ assertVisible: 'Your Plan' });
    expect(shell.slice(people)).toContainEqual({ extendedWaitUntil: { visible: 'In this search', timeout: 15000 } });
    expect(shell).toContainEqual({ assertNotVisible: { id: 'native-tab-people' } });
  });

  it('keeps Plan selected throughout the intake same-fragment smoke regression', () => {
    const shell = flow('shell');
    const repeated = shell.find(step => typeof step === 'object' && step.repeat)!.repeat as { times: number; commands: Step[] };
    expect(repeated.commands).toContainEqual({ assertVisible: { id: 'native-tab-plan', selected: true } });
    for (const key of ['homes', 'offers', 'add', 'brief']) {
      expect(repeated.commands).toContainEqual({ assertVisible: { id: `native-tab-${key}`, selected: false } });
    }
    expect(repeated.commands).not.toContainEqual({ assertVisible: { id: 'native-tab-people', selected: false } });
  });

  it('re-activates after browser dismissal without restarting or clearing the session, separately from the relaunch proof', () => {
    const shell = flow('shell');
    const close = shell.findIndex(step => step.tapOn === 'Done');
    expect(close).toBeGreaterThan(0);
    expect(shell[close + 1]).toEqual({launchApp:{appId:'com.jongodb.realti',stopApp:false,clearState:false}});
    expect(shell[close + 2]).toEqual({assertVisible:{id:'native-tab-bar'}});
    const stop = shell.findIndex(step => (step as unknown) === 'stopApp');
    // The earlier process restart remains a different operation and still proves persistence.
    expect(stop).toBeGreaterThan(-1);
    expect(stop).toBeLessThan(close);
    expect(shell[stop + 1]).toEqual({launchApp:{clearState:false}});
  });

  it('the E2E seed entry refuses nonlocal runs before loading database/auth modules', () => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', resolve(__dirname, '../../tests/ui/seed-native-smoke.ts'), '--apply', 'household', 'https://example.com'], {
      cwd: resolve(__dirname, '../..'), encoding: 'utf8', env: minimalEnv(),
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Native smoke seeding requires E2E_NEXT=start and REALTI_SERVER=local');
  });

  it.each([
    { apply: false, url: undefined, message: 'DRY RUN' },
    { apply: true, url: undefined, message: 'explicit harness DATABASE_URL' },
    { apply: true, url: 'postgresql://postgres:postgres@db.example.com:54360/postgres', message: 'explicit harness DATABASE_URL' },
    { apply: true, url: 'postgresql://postgres:postgres@127.0.0.1:54361/postgres', message: 'explicit harness DATABASE_URL' },
  ])('seed guard validates apply=$apply and database=$url without connecting', ({apply, url, message}) => {
    const env: Record<string, string | undefined> = {
      PATH: process.env.PATH, E2E_NEXT: 'start', REALTI_SERVER: 'local',
      REALTI_LOCAL_PORT: '3340', E2E_APP_PORT: '3340', E2E_DB_PORT: '54360', DATABASE_URL: url,
    };
    const result = spawnSync(process.execPath, ['--import', 'tsx', resolve(__dirname, '../../tests/ui/seed-native-smoke.ts'),
      ...(apply ? ['--apply'] : []), 'household', 'http://127.0.0.1:55000/source'], {
      cwd: resolve(__dirname, '../..'), encoding: 'utf8', env: Object.assign(minimalEnv(), env),
    });
    expect(result.status).toBe(apply ? 1 : 0);
    expect(result.stdout + result.stderr).toContain(message);
  });
  it('keeps requested screenshots inside each Maestro run output directory', () => {
    for (const name of ['sign-in', 'complete-sign-in', 'native-list-open', 'scroll-top', 'native-home-detail', 'shell', 'homes-list', 'unreachable']) {
      let screenshots = 0;
      const visit = (value: unknown) => {
        if (!value || typeof value !== 'object') return;
        for (const [key, item] of Object.entries(value)) {
          if (key === 'takeScreenshot') {
            screenshots++;
            expect(typeof item).toBe('string');
            expect(item).not.toContain('${EVIDENCE}');
            expect(item).not.toMatch(/^(?:\/|\.\.)/);
          } else visit(item);
        }
      };
      visit(flow(name));
      expect(screenshots).toBeGreaterThan(0);
    }
  });

  it.each(['', 'ready', 'prebuild', 'shell.yaml', 'tls-start'])('removes the private CA directory after success or failure: %p', failure => {
    const result = smoke({}, failure);
    expect(result.caRemoved).toBe(true);
    expect(result.events.filter((event: Event) => event.kind === 'ca-removed')).toHaveLength(1);
  });

  it.each([
    { E2E_APP_PORT: '55001', REALTI_LOCAL_PORT: '55001' },
    { E2E_DB_PORT: '55001' },
  ])('excludes public and database ports from TLS upstream selection: %j', env => {
    const result = smoke(env);
    expect(result.error).toBeUndefined();
    expect(result.events.find((event: Event) => event.kind === 'tls-start')).toMatchObject({ upstream: 'http://127.0.0.1:55002' });
  });

  it('trusts the CA only in its own simulator and uses the HTTPS local origin', () => {
    const result = smoke();
    const calls = commands(result);
    expect(calls.find(call => call.args?.includes('add-root-cert'))?.args).toEqual(['simctl', 'keychain', ownUDID, 'add-root-cert', expect.stringMatching(/ca.pem$/)]);
    expect(calls.find(call => call.command === 'xcodebuild')?.env).toMatchObject({ REALTI_LOCAL_SCHEME: 'https', E2E_NATIVE_TLS: '1' });
    expect(result.events.find((event: Event) => event.kind === 'tls-start')).toMatchObject({ port: 3340, upstream: 'http://127.0.0.1:55001' });
    expect(calls.some(call => /(?:^|\/)security$/.test(call.command ?? ''))).toBe(false);
    const source = readFileSync(resolve(__dirname, 'smoke-ios.mjs'), 'utf8');
    expect(source).not.toMatch(/['"](?:\/usr\/bin\/)?security['"]|login\.keychain|System\.keychain/);
  });

  it.each(['bad-team', 'bad-profile', 'bad-identity', 'bad-sdk'])('refuses a simulator build with %s effective settings', fail => {
    const result = smoke({}, fail);
    expect(result.error).toBeTruthy();
    expect(commands(result).filter(call => call.command === 'xcodebuild' && call.args?.includes('build'))).toHaveLength(0);
    expect(commands(result).filter(call => call.args?.includes('delete')).map(call => call.args))
      .toEqual([['simctl', 'delete', ownUDID]]);
  });

});
