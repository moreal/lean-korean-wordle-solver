import type { PixelImage, Rect, Rgb } from "./pixels.ts";

export interface FlatRegion {
  bounds: Rect;
  area: number;
  color: Rgb;
}

const MAX_STEP_BETWEEN_NEIGHBORS = 10;
const MAX_DRIFT_FROM_SEED = 20;

export function findFlatRegions(image: PixelImage, minArea: number): FlatRegion[] {
  const { width, height, data } = image;
  const visited = new Uint8Array(width * height);
  const pending = new Int32Array(width * height);
  const regions: FlatRegion[] = [];

  const isWithinDistance = (pixel: number, other: number, maxDistance: number) => {
    const a = pixel * 4;
    const b = other * 4;
    return (
      Math.abs(data[a] - data[b]) <= maxDistance &&
      Math.abs(data[a + 1] - data[b + 1]) <= maxDistance &&
      Math.abs(data[a + 2] - data[b + 2]) <= maxDistance
    );
  };

  for (let seed = 0; seed < visited.length; seed++) {
    if (visited[seed]) continue;
    let pendingCount = 0;
    const visit = (from: number, to: number) => {
      if (visited[to]) return;
      if (!isWithinDistance(from, to, MAX_STEP_BETWEEN_NEIGHBORS)) return;
      if (!isWithinDistance(seed, to, MAX_DRIFT_FROM_SEED)) return;
      visited[to] = 1;
      pending[pendingCount++] = to;
    };
    visited[seed] = 1;
    pending[pendingCount++] = seed;

    let area = 0;
    let red = 0, green = 0, blue = 0;
    let left = width, right = 0, top = height, bottom = 0;
    while (pendingCount > 0) {
      const pixel = pending[--pendingCount];
      const x = pixel % width;
      const y = (pixel - x) / width;
      area++;
      red += data[pixel * 4];
      green += data[pixel * 4 + 1];
      blue += data[pixel * 4 + 2];
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      if (x > 0) visit(pixel, pixel - 1);
      if (x < width - 1) visit(pixel, pixel + 1);
      if (y > 0) visit(pixel, pixel - width);
      if (y < height - 1) visit(pixel, pixel + width);
    }

    if (area < minArea) continue;
    regions.push({
      bounds: { left, top, width: right - left + 1, height: bottom - top + 1 },
      area,
      color: [red / area, green / area, blue / area],
    });
  }
  return regions;
}
