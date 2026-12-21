import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";

function createSquircleMaskSvg(size: number): Buffer {
  const inset = Math.max(0, Math.round(size * 0.01));
  const box = size - inset * 2;
  const rx = Math.round(box * 0.225);
  return Buffer.from(
    `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg"><rect x="${inset}" y="${inset}" width="${box}" height="${box}" rx="${rx}" ry="${rx}" fill="#ffffff"/></svg>`,
  );
}

async function renderMaskedPng(sourcePath: string, size: number): Promise<Buffer> {
  const resized = await sharp(sourcePath)
    .resize(size, size, { fit: "cover", kernel: sharp.kernel.lanczos3 })
    .ensureAlpha()
    .toBuffer();

  return sharp(resized)
    .composite([{ input: createSquircleMaskSvg(size), blend: "dest-in" }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

function buildIco(pngImages: ReadonlyArray<{ size: number; data: Buffer }>): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngImages.length, 4);

  const entries: Buffer[] = [];
  let offset = 6 + pngImages.length * 16;
  for (const image of pngImages) {
    const entry = Buffer.alloc(16);
    entry[0] = image.size >= 256 ? 0 : image.size;
    entry[1] = image.size >= 256 ? 0 : image.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += image.data.length;
  }

  return Buffer.concat([header, ...entries, ...pngImages.map((image) => image.data)]);
}

const outDir = resolve("build-tunabot");
mkdirSync(outDir, { recursive: true });
const sourcePath = resolve(outDir, "icon-source.jpg");

const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = await Promise.all(
  sizes.map(async (size) => ({
    size,
    data: await renderMaskedPng(sourcePath, size),
  })),
);

const png256 = pngs.find((item) => item.size === 256)?.data;
if (!png256) throw new Error("Failed to render 256px PNG.");

writeFileSync(resolve(outDir, "icon.png"), png256);
writeFileSync(resolve(outDir, "icon.ico"), buildIco(pngs));
process.stdout.write(
  "Generated transparent squircle build-tunabot/icon.png and build-tunabot/icon.ico from icon-source.jpg\n",
);
