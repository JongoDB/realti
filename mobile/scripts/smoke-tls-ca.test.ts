import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const childEnv: NodeJS.ProcessEnv = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, NODE_ENV: 'test' };
Reflect.deleteProperty(childEnv, 'NODE_ENV');

const helper = pathToFileURL(resolve(__dirname, 'smoke-tls-ca.mjs')).href;

function exercise(body: string) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { access, readFile, readdir, stat, mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
    import { tmpdir } from 'node:os';
    import { dirname, join } from 'node:path';
    import { execFile } from 'node:child_process';
    import { promisify } from 'node:util';
    import { X509Certificate, createPrivateKey, createPublicKey } from 'node:crypto';
    try {
      const { createSmokeCA } = await import(${JSON.stringify(helper)});
      ${body}
      console.log(JSON.stringify({ ok: true }));
    } catch (error) { console.log(JSON.stringify({ error: error.message })); process.exitCode = 1; }
  `], { encoding: 'utf8', env: childEnv, timeout: 30000 });
  expect(result.error).toBeUndefined();
  expect(result.stdout.trim()).toBe(JSON.stringify({ ok: true }));
  expect(result.status).toBe(0);
}

describe('docs/specs/native-apps.md — row 100b3 disposable local smoke CA', () => {
  it('puts all CA artifacts inside the owned run parent and removes only its CA child', () => {
    exercise(`
      const parent=await mkdtemp(join(tmpdir(),'realti-owned-ca-test-'));
      let ca;
      try {
        await writeFile(join(parent,'owner.json'),'owned fixture',{mode:0o600});
        ca=await createSmokeCA(async()=>{}, {parentDirectory:parent});
        assert.equal(dirname(ca.directory),parent);
        for(const path of [ca.caPath,ca.keyPath,ca.certPath])assert.equal(dirname(path),ca.directory);
        await ca.remove();
        assert.equal(await readFile(join(parent,'owner.json'),'utf8'),'owned fixture');
        assert.deepEqual(await readdir(parent),['owner.json']);
      } finally {await ca?.remove();await rm(parent,{recursive:true,force:true});}
    `);
  });

  it('removes a failed CA child while preserving its owned parent', () => {
    exercise(`
      const parent=await mkdtemp(join(tmpdir(),'realti-owned-ca-test-'));
      try {
        await assert.rejects(createSmokeCA(async()=>{throw new Error('synthetic failure');},{parentDirectory:parent}),/synthetic failure/);
        assert.deepEqual(await readdir(parent),[]);
      } finally {await rm(parent,{recursive:true,force:true});}
    `);
  });

  it('rejects a symlink parent without following it or running OpenSSL', () => {
    exercise(`
      const base=await mkdtemp(join(tmpdir(),'realti-owned-ca-test-'));
      let ca;
      try {
        const parent=join(base,'parent');const link=join(base,'link');await mkdir(parent,{mode:0o700});await symlink(parent,link);
        await assert.rejects(async()=>{ca=await createSmokeCA(async()=>{throw new Error('OpenSSL must not run');},{parentDirectory:link});},/parent/i);
        assert.deepEqual(await readdir(parent),[]);
      } finally {await ca?.remove();await rm(base,{recursive:true,force:true});}
    `);
  });

  it('creates private one-day CA and localhost credentials, then removes every artifact idempotently', () => {
    exercise(`
      const commands = [];
      const execute = promisify(execFile);
      const ca = await createSmokeCA(async (executable, args) => {
        assert.equal(executable, '/usr/bin/openssl');
        commands.push(args);
        await execute(executable, args, { env: { PATH: process.env.PATH }, timeout: 10000 });
      });
      try {
        assert.equal((await stat(ca.directory)).mode & 0o777, 0o700);
        for (const name of await readdir(ca.directory)) {
          assert.equal((await stat(join(ca.directory, name))).mode & 0o777, 0o600);
        }
        for (const path of [ca.caPath, ca.keyPath, ca.certPath]) assert.equal(dirname(path), ca.directory);
        const root = new X509Certificate(await readFile(ca.caPath));
        const leaf = new X509Certificate(await readFile(ca.certPath));
        assert.equal(root.ca, true);
        assert.equal(leaf.ca, false);
        assert.equal(root.verify(root.publicKey), true);
        assert.equal(leaf.verify(root.publicKey), true);
        assert.equal(leaf.checkHost('localhost'), 'localhost');
        assert.equal(leaf.checkIP('127.0.0.1'), '127.0.0.1');
        assert.equal(leaf.checkHost('example.com'), undefined);
        for (const cert of [root, leaf]) {
          assert.equal(Date.parse(cert.validTo) - Date.parse(cert.validFrom), 86400000);
        }
        const publicKey = createPublicKey(createPrivateKey(await readFile(ca.keyPath)));
        assert.deepEqual(publicKey.export({ type: 'spki', format: 'der' }), leaf.publicKey.export({ type: 'spki', format: 'der' }));
        assert.ok(commands.length >= 2);
        assert.ok(commands.every(args => !args.includes('-text') && !args.includes('-noout')));
      } finally { await ca.remove(); }
      await ca.remove();
      await assert.rejects(access(ca.directory), { code: 'ENOENT' });
    `);
  });

  it.each([1, 2, 3])('removes the private directory when construction command %i fails', failure => {
    exercise(`
      let directory;
      let count = 0;
      await assert.rejects(createSmokeCA(async (executable, args) => {
        assert.equal(executable, '/usr/bin/openssl');
        const output = args[args.indexOf('-out') + 1];
        directory = dirname(output);
        assert.equal((await stat(directory)).mode & 0o777, 0o700);
        for (const name of await readdir(directory)) {
          assert.equal((await stat(join(directory, name))).mode & 0o777, 0o600);
        }
        if (++count === ${failure}) throw new Error('synthetic OpenSSL failure');
      }), /synthetic OpenSSL failure/);
      assert.equal(count, ${failure});
      await assert.rejects(access(directory), { code: 'ENOENT' });
    `);
  });
});
