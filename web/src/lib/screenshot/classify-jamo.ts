import type { Glyph } from "./glyph.ts";
import { JAMO_SHAPES } from "./jamo-shapes.ts";
import type { Point, Stroke } from "./jamo-shapes.ts";

const MIN_BAR_ASPECT = 2;
const MIN_BAR_COVERAGE = 0.8;
const SAMPLE_SPACING = 0.08;
const MAX_INK_SAMPLES = 200;
const MAX_CONFIDENT_MISMATCH = 0.06;
const MIN_CONFIDENT_LEAD = 1.5;

export interface JamoGuess {
  jamo: string;
  isConfident: boolean;
}

function distance([ax, ay]: Point, [bx, by]: Point): number {
  return Math.sqrt((ax - bx) ** 2 + (ay - by) ** 2);
}

function distanceToSegment(point: Point, start: Point, end: Point): number {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const projection = ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / (dx * dx + dy * dy);
  const t = Math.max(0, Math.min(1, projection));
  return distance(point, [start[0] + t * dx, start[1] + t * dy]);
}

function distanceToStrokes(point: Point, strokes: readonly Stroke[]): number {
  let nearest = Infinity;
  for (const stroke of strokes) {
    for (let i = 1; i < stroke.length; i++) {
      nearest = Math.min(nearest, distanceToSegment(point, stroke[i - 1], stroke[i]));
    }
  }
  return nearest;
}

function distanceToNearest(point: Point, others: Point[]): number {
  let nearest = Infinity;
  for (const other of others) nearest = Math.min(nearest, distance(point, other));
  return nearest;
}

function sampleStroke(stroke: Stroke, spacing: number): Point[] {
  return stroke.slice(1).flatMap((end, i) => {
    const start = stroke[i];
    const steps = Math.max(1, Math.round(distance(start, end) / spacing));
    return Array.from({ length: steps + 1 }, (_, step): Point => [
      start[0] + ((end[0] - start[0]) * step) / steps,
      start[1] + ((end[1] - start[1]) * step) / steps,
    ]);
  });
}

function inkPoints(glyph: Glyph): Point[] {
  const points: Point[] = [];
  for (let y = 0; y < glyph.height; y++) {
    for (let x = 0; x < glyph.width; x++) if (glyph.isInk(x, y)) points.push([x, y]);
  }
  return points;
}

function estimateStrokeWidth(glyph: Glyph, ink: Point[]): number {
  let perimeter = 0;
  for (const [x, y] of ink) {
    if (!glyph.isInk(x - 1, y)) perimeter++;
    if (!glyph.isInk(x + 1, y)) perimeter++;
    if (!glyph.isInk(x, y - 1)) perimeter++;
    if (!glyph.isInk(x, y + 1)) perimeter++;
  }
  return (2 * ink.length) / perimeter;
}

function thinOut(points: Point[], maxCount: number): Point[] {
  const stride = Math.max(1, points.length / maxCount);
  return Array.from({ length: Math.floor(points.length / stride) }, (_, i) => points[Math.floor(i * stride)]);
}

function meanExcess(distances: number[], allowance: number): number {
  return distances.reduce((sum, value) => sum + Math.max(0, value - allowance), 0) / distances.length;
}

export function classifyJamo(glyph: Glyph): JamoGuess {
  const allInk = inkPoints(glyph);
  const aspect = glyph.width / glyph.height;
  const bar = aspect > 1 ? "ㅡ" : "ㅣ";
  const isElongated = aspect >= MIN_BAR_ASPECT || aspect <= 1 / MIN_BAR_ASPECT;
  if (isElongated && allInk.length >= glyph.width * glyph.height * MIN_BAR_COVERAGE) {
    return { jamo: bar, isConfident: true };
  }

  const strokeWidth = estimateStrokeWidth(glyph, allInk);
  const longestSide = Math.max(glyph.width, glyph.height);
  const ink = thinOut(allInk, MAX_INK_SAMPLES);
  const placeOnGlyph = ([x, y]: Point): Point => [
    (strokeWidth - 1) / 2 + x * (glyph.width - strokeWidth),
    (strokeWidth - 1) / 2 + y * (glyph.height - strokeWidth),
  ];
  const mismatchWith = (shape: readonly Stroke[]) => {
    const strokes = shape.map((stroke) => stroke.map(placeOnGlyph));
    const samples = strokes.flatMap((stroke) => sampleStroke(stroke, longestSide * SAMPLE_SPACING));
    const strayInk = meanExcess(ink.map((point) => distanceToStrokes(point, strokes)), strokeWidth / 2);
    const missingInk = meanExcess(samples.map((sample) => distanceToNearest(sample, ink)), strokeWidth / 2);
    return (strayInk + missingInk) / longestSide;
  };

  const mismatchByJamo = new Map<string, number>();
  for (const { jamo, aspects, strokes } of JAMO_SHAPES) {
    const [minAspect, maxAspect] = aspects;
    if (aspect < minAspect || aspect > maxAspect) continue;
    mismatchByJamo.set(jamo, Math.min(mismatchWith(strokes), mismatchByJamo.get(jamo) ?? Infinity));
  }
  const [best, runnerUp] = [...mismatchByJamo].sort((a, b) => a[1] - b[1]);
  if (!best) return { jamo: bar, isConfident: false };
  return {
    jamo: best[0],
    isConfident: best[1] <= MAX_CONFIDENT_MISMATCH && runnerUp[1] >= best[1] * MIN_CONFIDENT_LEAD,
  };
}
