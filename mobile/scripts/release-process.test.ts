import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { execute } from './release-ios';

describe('docs/specs/native-apps.md', () => {
  it('enforces the remaining processing budget and kills the helper process group', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'realti-release-deadline-'));
    const file = join(scratch, 'owned-pids.json');
    const env = { ...process.env }; Reflect.deleteProperty(env, 'NODE_USE_SYSTEM_CA'); Reflect.deleteProperty(env, 'NODE_ENV');
    const code = `
      const child = require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'});
      require('node:fs').writeFileSync(process.argv[1],JSON.stringify([process.pid,child.pid]));
      setInterval(()=>{},1000);
    `;
    let safety: ReturnType<typeof setTimeout> | undefined;
    try {
      await expect(Promise.race([
        execute(process.execPath, ['-e', code, file], { cwd: scratch, env, timeoutMs: 500 }),
        new Promise((_, reject) => { safety = setTimeout(() => reject(new Error('test fail-safe: helper did not time out')), 2500); }),
      ])).rejects.toMatchObject({ name: 'ReleaseTimeout' });
      const pids: number[] = JSON.parse(readFileSync(file, 'utf8'));
      for (const pid of pids) {
        const status = spawnSync('ps', ['-p', String(pid), '-o', 'stat='], { encoding: 'utf8' }).stdout.trim();
        expect(status === '' || status.startsWith('Z')).toBe(true);
      }
    } finally {
      clearTimeout(safety);
      // Also clean up the deliberately broken implementation during the RED run.
      try {
        const pids: number[] = JSON.parse(readFileSync(file, 'utf8'));
        for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; } }
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      rmSync(scratch, { recursive: true, force: true });
    }
  });
  it('interrupts its owned helper group when the operator interrupts the release wrapper', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'realti-release-interrupt-'));
    const file = join(scratch, 'owned-pids.json'); const result = join(scratch, 'result');
    const env = { ...process.env }; Reflect.deleteProperty(env, 'NODE_USE_SYSTEM_CA'); Reflect.deleteProperty(env, 'NODE_ENV');
    const childCode = `
      const child=require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'});
      require('node:fs').writeFileSync(process.argv[1],JSON.stringify([process.pid,child.pid]));
      setInterval(()=>{},1000);
    `;
    const program = `
      import { execute } from ${JSON.stringify(pathToFileURL(join(__dirname, 'release-ios.ts')).href)};
      import { writeFileSync } from 'node:fs';
      try { await execute(process.execPath,['-e',${JSON.stringify(childCode)},${JSON.stringify(file)}],{cwd:${JSON.stringify(scratch)},env:process.env}); }
      catch(error) { writeFileSync(${JSON.stringify(result)},error.name); }
    `;
    const parent = spawn(process.execPath, ['--input-type=module', '-e', program], { cwd: scratch, env, stdio: 'ignore' });
    const exited = new Promise<number | null>(resolveExit => parent.once('exit', code => resolveExit(code)));
    try {
      const deadline = Date.now() + 2000;
      while (!existsSync(file) && Date.now() < deadline) await new Promise(resolveWait => setTimeout(resolveWait, 20));
      expect(existsSync(file)).toBe(true);
      parent.kill('SIGINT');
      expect(await exited).toBe(130);
      expect(readFileSync(result, 'utf8')).toBe('ReleaseInterrupted');
      const pids: number[] = JSON.parse(readFileSync(file, 'utf8'));
      for (const pid of pids) {
        const status = spawnSync('ps', ['-p', String(pid), '-o', 'stat='], { encoding: 'utf8' }).stdout.trim();
        expect(status === '' || status.startsWith('Z')).toBe(true);
      }
    } finally {
      parent.kill('SIGKILL');
      if (existsSync(file)) for (const pid of JSON.parse(readFileSync(file, 'utf8')) as number[]) {
        try { process.kill(pid, 'SIGKILL'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
      }
      rmSync(scratch, { recursive: true, force: true });
    }
  });

});
