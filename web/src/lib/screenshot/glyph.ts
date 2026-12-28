import { colorDistance, pixelAt } from "./pixels.ts";
import type { PixelImage, Rect, Rgb } from "./pixels.ts";

const TILE_MARGIN = 0.15;
const MIN_CONTRAST = 50;
const MIN_INK_RATIO = 0.002;

export interface Glyph {
  width: number;
  height: number;
  isInk(x: number, y: number): boolean;
}

export function extractGlyph(image: PixelImage, tile: Rect, fill: Rgb): Glyph | null {
  const left = Math.ceil(tile.left + tile.width * TILE_MARGIN);
  const top = Math.ceil(tile.top + tile.height * TILE_MARGIN);
  const right = Math.floor(tile.left + tile.width * (1 - TILE_MARGIN));
  const bottom = Math.floor(tile.top + tile.height * (1 - TILE_MARGIN));

  let contrast = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      contrast = Math.max(contrast, colorDistance(pixelAt(image, x, y), fill));
    }
  }
  if (contrast < MIN_CONTRAST) return null;

  const isInkAt = (x: number, y: number) => colorDistance(pixelAt(image, x, y), fill) > contrast / 2;
  let inkCount = 0;
  let inkLeft = right, inkRight = left, inkTop = bottom, inkBottom = top;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      if (!isInkAt(x, y)) continue;
      inkCount++;
      inkLeft = Math.min(inkLeft, x);
      inkRight = Math.max(inkRight, x);
      inkTop = Math.min(inkTop, y);
      inkBottom = Math.max(inkBottom, y);
    }
  }
  if (inkCount < tile.width * tile.height * MIN_INK_RATIO) return null;

  const width = inkRight - inkLeft + 1;
  const height = inkBottom - inkTop + 1;
  return {
    width,
    height,
    isInk: (x, y) => x >= 0 && y >= 0 && x < width && y < height && isInkAt(inkLeft + x, inkTop + y),
  };
}
