import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const childEnv: NodeJS.ProcessEnv = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, NODE_ENV: 'test' };
Reflect.deleteProperty(childEnv, 'NODE_ENV');

describe('docs/specs/native-apps.md — smoke process cleanup', () => {
  it.each(['register', 'forget'])('waits for teardown and surfaces a failed %s ownership hook', hook => {
    const directory = mkdtempSync(join(tmpdir(), 'realti-smoke-process-'));
    const runner = pathToFileURL(resolve(__dirname, 'smoke-ios.mjs')).href;
    try {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import { startSmokeProcess } from ${JSON.stringify(runner)};
        let child;
        let error;
        try {
          child = startSmokeProcess(process.execPath, ['-e', "process.stdout.write('ready');setInterval(()=>{},1000)"], {
            cwd:${JSON.stringify(directory)}, env:{}, log:${JSON.stringify(join(directory, 'child.log'))},
            registerProcess(){if(${JSON.stringify(hook)}==='register')throw new Error('register failed');},
            forgetProcess(){if(${JSON.stringify(hook)}==='forget')throw new Error('forget failed');}
          });
          await child.stop();
        } catch (failure) { error=failure.message; }
        console.log(JSON.stringify({error,returned:!!child,ended:child?.ended??false}));
      `], {encoding:'utf8',env:childEnv,timeout:5000});
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({error:hook+' failed',returned:true,ended:true});
    } finally {rmSync(directory,{recursive:true,force:true});}
  });

  it('does not signal an exited process group again after graceful shutdown', () => {
    const directory = mkdtempSync(join(tmpdir(), 'realti-smoke-process-'));
    const runner = pathToFileURL(resolve(__dirname, 'smoke-ios.mjs')).href;
    try {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import { startSmokeProcess } from ${JSON.stringify(runner)};
        const realKill = process.kill;
        const signals = [];
        process.kill = (pid, signal) => {
          signals.push(signal);
          if (signal === 'SIGKILL') throw Object.assign(new Error('process group already exited'), {code:'EPERM'});
          return realKill(pid, signal);
        };
        const child = startSmokeProcess(process.execPath, ['-e', "process.on('SIGTERM',()=>process.exit(0));process.stdout.write('ready');setInterval(()=>{},1000)"], {
          cwd: ${JSON.stringify(directory)}, env: {}, log: ${JSON.stringify(join(directory, 'child.log'))}
        });
        const deadline = Date.now() + 2000;
        while (!child.stdout.includes('ready') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
        try {
          if (!child.stdout.includes('ready')) throw new Error('child not ready');
          await child.stop();
          console.log(JSON.stringify({signals,ended:child.ended}));
        } catch (error) { console.log(JSON.stringify({error:error.message,signals})); }
        finally { process.kill = realKill; await child.exited; }
      `], { encoding: 'utf8', env: childEnv });
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({ signals: ['SIGTERM'], ended: true });
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
