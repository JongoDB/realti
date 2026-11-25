import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import config from '../app.config';

const mobile = resolve(__dirname, '..');
const generator = join(mobile, 'scripts/generate-assets.mjs');
const assets = ['icon.png', 'splash.png'];

describe('docs/specs/native-apps.md', () => {
  it.each(assets)('ships %s as a 1024 px opaque RGB PNG with the Realti mark on ground', async name => {
    const file = join(mobile, 'assets', name);
    expect(existsSync(file)).toBe(true);
    expect(await sharp(file).metadata()).toMatchObject({
      format: 'png', width: 1024, height: 1024, channels: 3, hasAlpha: false, space: 'srgb',
    });
    const pixels = await sharp(file).raw().toBuffer();
    for (const [x, y] of [[0, 0], [1023, 0], [0, 1023], [1023, 1023]]) {
      const offset = (y * 1024 + x) * 3;
      expect([...pixels.subarray(offset, offset + 3)]).toEqual([244, 245, 243]);
    }
    const door = (700 * 1024 + 512) * 3;
    expect([...pixels.subarray(door, door + 3)]).toEqual([31, 78, 90]);
  });

  it('regenerates the checked-in icon and splash deterministically regardless of working directory', () => {
    expect(existsSync(generator)).toBe(true);
    const before = assets.map(name => readFileSync(join(mobile, 'assets', name)));
    const directory = mkdtempSync(join(tmpdir(), 'realti-assets-'));
    const childEnv = { ...process.env };
    Reflect.deleteProperty(childEnv, 'NODE_USE_SYSTEM_CA');
    Reflect.deleteProperty(childEnv, 'NODE_ENV');
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = spawnSync(process.execPath, [generator], {
          cwd: directory, encoding: 'utf8', env: childEnv,
        });
        expect(result.status).toBe(0);
        assets.forEach((name, index) => {
          expect(readFileSync(join(mobile, 'assets', name))).toEqual(before[index]);
        });
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('configures the generated icon and contained splash on ground with the plugin default image width', () => {
    expect(config.icon).toBe('./assets/icon.png');
    expect(config).not.toHaveProperty('splash');
    // SDK 58's plugin defaults imageWidth to 100; the spec requires no size override.
    expect(config.plugins).toContainEqual(['expo-splash-screen', {
      image: './assets/splash.png', resizeMode: 'contain', backgroundColor: '#f4f5f3',
    }]);
  });
});
