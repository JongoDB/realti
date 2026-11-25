import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const childEnv: NodeJS.ProcessEnv = {PATH:process.env.PATH,TMPDIR:process.env.TMPDIR,NODE_ENV:'test'};
Reflect.deleteProperty(childEnv,'NODE_ENV');
const runner = pathToFileURL(resolve(__dirname, 'smoke-ios.mjs')).href;

describe('docs/specs/native-apps.md — smoke interruption', () => {
  it.each(['SIGINT', 'SIGTERM', 'SIGHUP'])('finishes cleanup through repeated real %s and a terminal hangup', first => {
    const directory = mkdtempSync(join(tmpdir(), 'realti-smoke-signals-test-'));
    const child = `
      import { runSmoke, installSmokeSignalHandlers } from ${JSON.stringify(runner)};
      import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
      const controller = new AbortController();
      const remove = installSmokeSignalHandlers(controller);
      const keepAlive = setInterval(()=>{},1000);
      const ca = ${JSON.stringify(join(directory, 'ca'))};
      try {
        await runSmoke({root:${JSON.stringify(directory)}, env:{APPLE_TEAM_ID:'TEAM123456'}, signal:controller.signal, io:{
          sweepResources:async()=>{},
          createResources:async()=>({directory:${JSON.stringify(directory)},simulatorName:'fake',registerProcess(){},forgetProcess(){},remove:async()=>{}}),
          checkPorts:async()=>{},
          serveFixture:async()=>({url:'http://127.0.0.1:55000/source',stop:async()=>{
            process.stdout.write('cleaning\\n');
            await new Promise(resolve=>setTimeout(resolve,200));
          }}),
          createCA:async()=>{mkdirSync(ca);writeFileSync(ca+'/fixture-key','fake fixture');return {remove:async()=>rmSync(ca,{recursive:true,force:true})};},
          run:async(command,args)=>{
            if(command==='lsof') return '';
            process.stdout.write('ready\\n');
            await new Promise((resolve,reject)=>controller.signal.addEventListener('abort',()=>reject(controller.signal.reason),{once:true}));
          }
        }});
      } catch { process.exitCode=1; }
      finally { clearInterval(keepAlive); remove(); process.stdout.write('cleaned\\n'); }
    `;
    try {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import { spawn } from 'node:child_process';
        import { existsSync } from 'node:fs';
        const child=spawn(process.execPath,['--input-type=module','-e',${JSON.stringify(child)}],{env:process.env});
        let stdout='', stderr='', sent=false, repeated=false;
        child.stdout.on('data',chunk=>{
          stdout+=chunk;
          if(!sent && stdout.includes('ready')){sent=true;child.kill(${JSON.stringify(first)});}
          if(!repeated && stdout.includes('cleaning')){repeated=true;child.kill(${JSON.stringify(first)});child.kill('SIGHUP');}
        });
        child.stderr.on('data',chunk=>stderr+=chunk);
        const timeout=setTimeout(()=>child.kill('SIGKILL'),5000);
        child.on('close',(code,signal)=>{clearTimeout(timeout);console.log(JSON.stringify({code,signal,stdout,stderr,repeated,caExists:existsSync(${JSON.stringify(join(directory, 'ca'))})}));});
      `], {encoding:'utf8', env:childEnv});
      expect(result.status).toBe(0);
      const output=JSON.parse(result.stdout);
      expect(output).toMatchObject({code:1,signal:null,repeated:true,caExists:false});
      expect(output.stdout).toContain('cleaned');
    } finally { rmSync(directory,{recursive:true,force:true}); }
  });
});
