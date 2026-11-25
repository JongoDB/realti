import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const helper = pathToFileURL(resolve(__dirname, 'smoke-resources.mjs')).href;
const childEnv: NodeJS.ProcessEnv = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, NODE_ENV: 'test' };
Reflect.deleteProperty(childEnv, 'NODE_ENV');

function exercise(body: string) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, lstatSync,
      chmodSync, symlinkSync, renameSync, existsSync, rmSync } from 'node:fs';
    import { tmpdir } from 'node:os';
    import { basename, join } from 'node:path';
    const base = mkdtempSync(join(tmpdir(), 'realti-resource-test-'));
    const root = join(base, 'tree');
    const otherRoot = join(base, 'other-tree');
    const temporaryDirectory = join(base, 'tmp');
    for (const path of [root, otherRoot, temporaryDirectory]) mkdirSync(path, {mode:0o700});
    const firstStart = 'Wed Nov 25 17:00:00 2026';
    const secondStart = 'Wed Nov 25 17:00:01 2026';
    const starts = new Map([[101, firstStart], [202, firstStart], [303, firstStart]]);
    const groups = new Set([202,303]);
    const processStart = pid => starts.get(pid) ?? null;
    const groupExists = pid => groups.has(pid);
    const options = {temporaryDirectory, pid:101, processStart, groupExists};
    const calls = [];
    const kills = [];
    const ownedUDID = '11111111-2222-4333-8444-555555555555';
    let devices = [];
    const command = async (executable, args) => {
      calls.push({executable,args});
      assert.equal(executable, 'xcrun');
      if (args.includes('list')) return JSON.stringify({devices:{ios27:devices}});
      assert.equal(args[0], 'simctl');
      assert.ok(['shutdown','delete'].includes(args[1]));
      assert.equal(args[2], ownedUDID);
      return '';
    };
    const io = {temporaryDirectory, processStart, groupExists,
      killGroup: (pid, signal) => {kills.push({pid,signal});starts.delete(pid);groups.delete(pid);}, wait:async()=>{}};
    try {
      const {createSmokeResources, sweepSmokeResources} = await import(${JSON.stringify(helper)});
      ${body}
      console.log(JSON.stringify({ok:true}));
    } catch (error) { console.log(JSON.stringify({error:error.message})); process.exitCode=1; }
    finally { rmSync(base,{recursive:true,force:true}); }
  `], { encoding: 'utf8', env: childEnv, timeout: 15000 });
  expect(result.error).toBeUndefined();
  expect(result.stdout.trim()).toBe(JSON.stringify({ ok: true }));
  expect(result.status).toBe(0);
}

describe('docs/specs/native-apps.md — row 100b3 ownership and SIGKILL resource recovery', () => {
  it('records the current owner through the default local ps lstart lookup', () => {
    exercise(`
      const run=createSmokeResources(root,{temporaryDirectory});
      try {
        const lease=JSON.parse(readFileSync(join(run.directory,'owner.json')));
        assert.equal(lease.owner.pid,process.pid);
        assert.match(lease.owner.start,/^[A-Z][a-z]{2} [A-Z][a-z]{2} /);
      } finally {await run.remove();}
    `);
  });

  it('creates private unique runs with a stable namespace per canonical worktree and synchronous process registration', () => {
    exercise(`
      const first = createSmokeResources(root, options);
      const second = createSmokeResources(root, options);
      const foreign = createSmokeResources(otherRoot, options);
      assert.notEqual(first.directory, second.directory);
      assert.notEqual(first.simulatorName, second.simulatorName);
      const prefix = name => basename(name).slice(0,-6);
      assert.equal(prefix(first.directory), prefix(second.directory));
      assert.notEqual(prefix(first.directory), prefix(foreign.directory));
      assert.equal((lstatSync(first.directory).mode & 0o777), 0o700);
      assert.equal((lstatSync(join(first.directory,'owner.json')).mode & 0o777), 0o600);
      assert.equal(first.registerProcess(202), true);
      assert.equal(first.registerProcess(202), true);
      assert.equal(JSON.parse(readFileSync(join(first.directory,'owner.json'))).processes.length, 1);
      starts.delete(303);
      assert.equal(first.registerProcess(303), false);
      starts.delete(202);groups.delete(202);
      assert.equal(first.forgetProcess(202), true);
      assert.equal(first.forgetProcess(202), false);
      assert.deepEqual(JSON.parse(readFileSync(join(first.directory,'owner.json'))).processes, []);
      assert.throws(()=>first.registerProcess(0), /pid/i);
      await first.remove(); await first.remove();
      await second.remove(); await foreign.remove();
      assert.equal(existsSync(first.directory), false);
    `);
  });

  it('sweeps only stale leased resources in this worktree, including nested CA files and the exact simulator name', () => {
    exercise(`
      const stale = createSmokeResources(root, options);
      stale.registerProcess(202);
      mkdirSync(join(stale.directory,'ca'), {mode:0o700});
      writeFileSync(join(stale.directory,'ca','key.pem'),'synthetic fixture',{mode:0o600});
      starts.set(404,secondStart);
      const active = createSmokeResources(root, {...options,pid:404});
      const foreign = createSmokeResources(otherRoot, options);
      const legacy = join(temporaryDirectory,'realti-smoke-ca-legacy'); mkdirSync(legacy,{mode:0o700});
      devices = [
        {udid:ownedUDID,name:stale.simulatorName,state:'Booted'},
        {udid:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',name:active.simulatorName,state:'Booted'},
        {udid:'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee',name:foreign.simulatorName,state:'Booted'},
        {udid:'cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee',name:stale.simulatorName+' foreign',state:'Booted'},
        {udid:'dddddddd-bbbb-4ccc-8ddd-eeeeeeeeeeee',name:'Realti smoke legacy',state:'Booted'},
      ];
      starts.delete(101);
      await sweepSmokeResources(root,command,io);
      assert.deepEqual(kills,[{pid:202,signal:'SIGTERM'}]);
      assert.deepEqual(calls.map(c=>c.args),[
        ['simctl','list','devices','--json'],['simctl','shutdown',ownedUDID],['simctl','delete',ownedUDID],
      ]);
      assert.equal(existsSync(stale.directory),false);
      assert.equal(existsSync(active.directory),true);
      assert.equal(existsSync(foreign.directory),true);
      assert.equal(existsSync(legacy),true);
    `);
  });

  it('preserves an active owner and all of its resources without simulator or group commands', () => {
    exercise(`
      const active = createSmokeResources(root,options); active.registerProcess(202);
      await sweepSmokeResources(root,command,io);
      assert.equal(existsSync(active.directory),true);
      assert.deepEqual(kills,[]); assert.deepEqual(calls,[]);
    `);
  });

  it('treats a reused owner PID as stale but never signals a reused registered leader PID', () => {
    exercise(`
      const stale=createSmokeResources(root,options); stale.registerProcess(202);
      starts.set(101,secondStart); starts.set(202,secondStart);groups.delete(202);
      await sweepSmokeResources(root,command,io);
      assert.equal(existsSync(stale.directory),false);
      assert.deepEqual(kills,[]);
    `);
  });

  it('does not signal a forgotten process even while that PID remains live', () => {
    exercise(`
      const stale=createSmokeResources(root,options); stale.registerProcess(202); groups.delete(202);stale.forgetProcess(202);
      starts.delete(101);
      await sweepSmokeResources(root,command,io);
      assert.equal(existsSync(stale.directory),false); assert.deepEqual(kills,[]);
    `);
  });

  it('retains recovery ownership when normal cleanup leaves a matching child leader alive', () => {
    exercise(`
      const run=createSmokeResources(root,options);run.registerProcess(202);
      await assert.rejects(run.remove(),/live|running/i);
      assert.equal(existsSync(run.directory),true);
      starts.delete(202);groups.delete(202);
      run.forgetProcess(202);
      await run.remove();
      assert.equal(existsSync(run.directory),false);
    `);
  });

  it.each(['unchanged', 'reused'])('escalates only while a recorded leader identity remains live: %s', state => {
    exercise(`
      const stale=createSmokeResources(root,options); stale.registerProcess(202); starts.delete(101);
      let waited=false;
      io.killGroup=(pid,signal)=>{kills.push({pid,signal});if(signal==='SIGKILL'){starts.delete(pid);groups.delete(pid);}};
      io.wait=async()=>{waited=true;if(${JSON.stringify(state)}==='reused'){starts.set(202,secondStart);groups.delete(202);}};
      await sweepSmokeResources(root,command,io);
      assert.equal(waited,true);
      assert.deepEqual(kills,${state === 'unchanged' ? "[{pid:202,signal:'SIGTERM'},{pid:202,signal:'SIGKILL'}]" : "[{pid:202,signal:'SIGTERM'}]"});
      assert.equal(existsSync(stale.directory),false);
    `);
  });

  it.each(['gone', 'reused'])('retains the lease when the leader is %s after TERM but descendants remain', state => {
    exercise(`
      const run=createSmokeResources(root,options);run.registerProcess(202);starts.delete(101);
      io.killGroup=(pid,signal)=>{
        kills.push({pid,signal});
        if(${JSON.stringify(state)}==='gone')starts.delete(pid);else starts.set(pid,secondStart);
      };
      await assert.rejects(sweepSmokeResources(root,command,io),/group.*(live|remain)|identity/i);
      assert.equal(existsSync(run.directory),true);
      assert.deepEqual(kills,[{pid:202,signal:'SIGTERM'}]);assert.deepEqual(calls,[]);
    `);
  });

  it('waits for surviving descendants to exit during grace after the leader exits', () => {
    exercise(`
      const run=createSmokeResources(root,options);run.registerProcess(202);starts.delete(101);
      let waited=false;
      io.killGroup=(pid,signal)=>{kills.push({pid,signal});starts.delete(pid);};
      io.wait=async()=>{waited=true;groups.delete(202);};
      await sweepSmokeResources(root,command,io);
      assert.equal(waited,true);assert.equal(existsSync(run.directory),false);
      assert.deepEqual(kills,[{pid:202,signal:'SIGTERM'}]);
    `);
  });

  it('preserves an already leaderless live group without sending any signal', () => {
    exercise(`
      const run=createSmokeResources(root,options);run.registerProcess(202);starts.delete(101);starts.delete(202);
      await assert.rejects(sweepSmokeResources(root,command,io),/group.*(live|remain)|identity/i);
      assert.equal(existsSync(run.directory),true);assert.deepEqual(kills,[]);assert.deepEqual(calls,[]);
    `);
  });

  it('preserves recovery ownership if descendants survive SIGKILL of a matching leader', () => {
    exercise(`
      const run=createSmokeResources(root,options);run.registerProcess(202);starts.delete(101);
      io.killGroup=(pid,signal)=>{kills.push({pid,signal});if(signal==='SIGKILL')starts.delete(pid);};
      await assert.rejects(sweepSmokeResources(root,command,io),/group.*(live|remain)|did not exit/i);
      assert.equal(existsSync(run.directory),true);
      assert.deepEqual(kills,[{pid:202,signal:'SIGTERM'},{pid:202,signal:'SIGKILL'}]);assert.deepEqual(calls,[]);
    `);
  });

  it('retains the lease when a group probe cannot establish termination', () => {
    exercise(`
      const run=createSmokeResources(root,options);run.registerProcess(202);starts.delete(101);
      await assert.rejects(sweepSmokeResources(root,command,{...io,groupExists:()=>{throw new Error('group probe unavailable');}}),/group probe/);
      assert.equal(existsSync(run.directory),true);assert.deepEqual(kills,[]);assert.deepEqual(calls,[]);
    `);
  });

  it('does not forget or remove a registered group just because its leader closed', () => {
    exercise(`
      const run=createSmokeResources(root,options);run.registerProcess(202);starts.delete(202);
      assert.equal(run.forgetProcess(202),false);
      await assert.rejects(run.remove(),/group.*live|running/i);
      assert.equal(existsSync(run.directory),true);
      assert.equal(JSON.parse(readFileSync(join(run.directory,'owner.json'))).processes.length,1);
      groups.delete(202);assert.equal(run.forgetProcess(202),true);await run.remove();
      assert.equal(existsSync(run.directory),false);
    `);
  });

  it.each(['ESRCH','EPERM'])('uses only signal zero for the default group probe and handles %s conservatively', code => {
    exercise(`
      const run=createSmokeResources(root,{temporaryDirectory,pid:101,processStart});run.registerProcess(202);
      const original=process.kill;const probes=[];
      process.kill=(pid,signal)=>{probes.push({pid,signal});throw Object.assign(new Error('synthetic probe'),{code:${JSON.stringify(code)}});};
      try {
        assert.equal(run.forgetProcess(202),${code === 'ESRCH'});
        assert.deepEqual(probes,[{pid:-202,signal:0}]);
        if(${JSON.stringify(code)}==='EPERM')await assert.rejects(run.remove(),/group.*live|running/i);
      } finally {process.kill=original;}
    `);
  });

  it.each([
    "writeFileSync(join(run.directory,'owner.json'),'not JSON')",
    "rmSync(join(run.directory,'owner.json'))",
    "chmodSync(run.directory,0o755)",
    "chmodSync(join(run.directory,'owner.json'),0o644)",
    "const p=join(run.directory,'owner.json');const d=JSON.parse(readFileSync(p));d.kind='unknown';writeFileSync(p,JSON.stringify(d))",
    "const p=join(run.directory,'owner.json');const d=JSON.parse(readFileSync(p));d.root=otherRoot;writeFileSync(p,JSON.stringify(d))",
    "const p=join(run.directory,'owner.json');const d=JSON.parse(readFileSync(p));d.simulatorName='Realti smoke foreign';writeFileSync(p,JSON.stringify(d))",
    "const p=join(run.directory,'owner.json');const d=JSON.parse(readFileSync(p));d.processes=[{pid:0,start:firstStart}];writeFileSync(p,JSON.stringify(d))",
  ])('preserves unknown or unsafe ownership: %s', mutation => {
    exercise(`
      const run=createSmokeResources(root,options); starts.delete(101);
      ${mutation};
      await sweepSmokeResources(root,command,io);
      assert.equal(existsSync(run.directory),true); assert.deepEqual(calls,[]); assert.deepEqual(kills,[]);
    `);
  });

  it.each(['directory', 'manifest', 'nested'])('never sweeps a %s symlink', location => {
    exercise(`
      const run=createSmokeResources(root,options); starts.delete(101);
      const outside=join(base,'outside'); mkdirSync(outside,{mode:0o700});
      writeFileSync(join(outside,'keep'),'foreign fixture',{mode:0o600});
      if(${JSON.stringify(location)}==='directory') {
        renameSync(run.directory,join(base,'moved'));symlinkSync(outside,run.directory);
      } else if(${JSON.stringify(location)}==='manifest') {
        renameSync(join(run.directory,'owner.json'),join(outside,'owner.json'));
        symlinkSync(join(outside,'owner.json'),join(run.directory,'owner.json'));
      } else symlinkSync(outside,join(run.directory,'ca'));
      await sweepSmokeResources(root,command,io);
      assert.equal(existsSync(run.directory),true);
      assert.equal(readFileSync(join(outside,'keep'),'utf8'),'foreign fixture');
      assert.deepEqual(calls,[]);assert.deepEqual(kills,[]);
    `);
  });

  it('preserves leases if process identity cannot be established', () => {
    exercise(`
      const run=createSmokeResources(root,options);
      await sweepSmokeResources(root,command,{...io,processStart:()=>{throw new Error('ps unavailable');}});
      assert.equal(existsSync(run.directory),true);assert.deepEqual(calls,[]);assert.deepEqual(kills,[]);
    `);
  });

  it('retains recovery metadata when group cleanup fails', () => {
    exercise(`
      const run=createSmokeResources(root,options);run.registerProcess(202);starts.delete(101);
      await assert.rejects(sweepSmokeResources(root,command,{...io,killGroup:()=>{throw Object.assign(new Error('denied'),{code:'EPERM'});}}),/denied/);
      assert.equal(existsSync(run.directory),true);assert.deepEqual(calls,[]);
    `);
  });

  it('retains recovery metadata when simulator cleanup fails and succeeds on retry', () => {
    exercise(`
      const run=createSmokeResources(root,options);starts.delete(101);
      devices=[{name:run.simulatorName,udid:ownedUDID,state:'Shutdown'}];
      await assert.rejects(sweepSmokeResources(root,async(executable,args)=>{
        if(args.includes('delete'))throw new Error('synthetic simulator failure');
        return command(executable,args);
      },io),/synthetic simulator failure/);
      assert.equal(existsSync(run.directory),true);
      await sweepSmokeResources(root,command,io);
      assert.equal(existsSync(run.directory),false);
    `);
  });

  it('rechecks ownership after awaited simulator I/O before removing a run directory', () => {
    exercise(`
      const run=createSmokeResources(root,options);starts.delete(101);
      await sweepSmokeResources(root,async()=>{
        const p=join(run.directory,'owner.json');const lease=JSON.parse(readFileSync(p));
        lease.owner={pid:303,start:firstStart};writeFileSync(p,JSON.stringify(lease));
        return JSON.stringify({devices:{ios27:[]}});
      },io);
      assert.equal(existsSync(run.directory),true);
    `);
  });
});
