import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

// The mockup's house drawings (docs/mockups/assets) as JPEGs, standing in for listing photos and
// uploaded photos in the Playwright specs. A cover is its home's drawing as the specs have always
// drawn it. The rest of a seeded gallery (".../realti-seed-<home>-<n>-cc_ft_960.jpg", tests/ui/session.ts
// richGalleries) turns through the drawings with its own crop, mirror, and light, so swiping or a
// mosaic shows distinct pictures rather than one picture repeated.

const drawings = ["farmhouse", "craftsman", "ranch", "colonial"] as const;
type Drawing = (typeof drawings)[number];

function homeDrawing(url: string): Drawing | null {
  if (url.includes("dogwood")) return "farmhouse";
  if (url.includes("saddle")) return "craftsman";
  if (url.includes("brantley") || url.includes("rdcpix")) return "ranch";
  if (url.includes("/api/photos/")) return "colonial";
  return null;
}

const made = new Map<string, Promise<Buffer>>();

function render(drawing: Drawing, variant: number) {
  const key = `${drawing}:${variant}`;
  let picture = made.get(key);
  if (!picture) {
    picture = readFile(path.join("docs/mockups/assets", `house-${drawing}.svg`)).then(async (svg) => {
      if (variant === 0) return sharp(svg).resize(960, 600).jpeg({ quality: 88 }).toBuffer();
      const zoom = [1.2, 1.45, 1.7][variant % 3] ?? 1.2;
      const width = Math.round(960 * zoom);
      const height = Math.round(600 * zoom);
      const left = Math.round((width - 960) * ([0, 0.5, 1][Math.floor(variant / 3) % 3] ?? 0));
      const top = Math.round((height - 600) * (variant % 2 === 0 ? 0.35 : 0.8));
      let image = sharp(await sharp(svg).resize(width, height).png().toBuffer()).extract({ left, top, width: 960, height: 600 });
      if (variant % 2 === 1) image = image.flop();
      image = image.modulate({ brightness: 0.9 + (variant % 4) * 0.05, saturation: 0.85 + (variant % 3) * 0.12, hue: ((variant * 17) % 40) - 20 });
      return image.jpeg({ quality: 88 }).toBuffer();
    });
    made.set(key, picture);
  }
  return picture;
}

// The JPEG to serve for an image URL, or null when the URL isn't one of the seeded pictures.
export function housePicture(url: string): Promise<Buffer> | null {
  const base = homeDrawing(url);
  if (!base) return null;
  const photo = Number(url.match(/realti-seed-[a-z]+-(\d+)-cc_ft/)?.[1] ?? 1);
  if (photo <= 1) return render(base, 0);
  const drawing = drawings[(drawings.indexOf(base) + photo - 1) % drawings.length] ?? base;
  return render(drawing, photo);
}
