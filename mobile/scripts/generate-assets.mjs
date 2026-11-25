import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

// Resolve from this script so regeneration also works outside the repository root.
const source = new URL('../../app/icon.svg', import.meta.url);
const assets = new URL('../assets/', import.meta.url);
const image = await sharp(fileURLToPath(source))
  .resize(1024, 1024)
  .flatten({ background: '#f4f5f3' })
  .removeAlpha()
  .toColourspace('srgb')
  .png()
  .toBuffer();

await mkdir(assets, { recursive: true });
for (const name of ['icon.png', 'splash.png']) {
  await writeFile(new URL(name, assets), image);
  console.log(`Generated mobile/assets/${name}`);
}
