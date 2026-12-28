import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import type { PixelImage } from "../src/lib/screenshot/pixels.ts";

const SIGNATURE_LENGTH = 8;
const CHUNK_OVERHEAD = 12;
const RGB_BYTES = 3;

export function readUnfilteredRgbPng(name: string): PixelImage {
  const file = readFileSync(new URL(`./fixtures/${name}.png`, import.meta.url));
  const width = file.readUInt32BE(16);
  const height = file.readUInt32BE(20);

  const compressed: Buffer[] = [];
  for (let offset = SIGNATURE_LENGTH; offset < file.length;) {
    const length = file.readUInt32BE(offset);
    const type = file.toString("latin1", offset + 4, offset + 8);
    if (type === "IDAT") compressed.push(file.subarray(offset + 8, offset + 8 + length));
    offset += length + CHUNK_OVERHEAD;
  }

  const scanlines = inflateSync(Buffer.concat(compressed));
  const scanlineLength = 1 + width * RGB_BYTES;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const scanline = scanlines.subarray(y * scanlineLength, (y + 1) * scanlineLength);
    if (scanline[0] !== 0) throw new Error(`${name}.png uses scanline filter ${scanline[0]}`);
    for (let x = 0; x < width; x++) {
      const target = (y * width + x) * 4;
      data.set(scanline.subarray(1 + x * RGB_BYTES, 1 + (x + 1) * RGB_BYTES), target);
      data[target + 3] = 255;
    }
  }
  return { width, height, data };
}
