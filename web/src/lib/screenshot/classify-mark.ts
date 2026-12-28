import type { Mark } from "../types.ts";
import type { Rgb } from "./pixels.ts";

export interface MarkGuess {
  mark: Mark;
  isConfident: boolean;
}

const MAX_GRAY_CHROMA = 45;
const YELLOW_HUES = [30, 70] as const;
const GREEN_HUES = [80, 170] as const;

function hueOf([red, green, blue]: Rgb, chroma: number): number {
  const max = Math.max(red, green, blue);
  if (max === red) return (60 * ((green - blue) / chroma) + 360) % 360;
  if (max === green) return 60 * ((blue - red) / chroma) + 120;
  return 60 * ((red - green) / chroma) + 240;
}

const isWithin = (value: number, [min, max]: readonly [number, number]) => value >= min && value <= max;

export function classifyMark(fill: Rgb): MarkGuess {
  const chroma = Math.max(...fill) - Math.min(...fill);
  if (chroma <= MAX_GRAY_CHROMA) return { mark: "o", isConfident: true };
  const hue = hueOf(fill, chroma);
  if (isWithin(hue, YELLOW_HUES)) return { mark: "b", isConfident: true };
  if (isWithin(hue, GREEN_HUES)) return { mark: "s", isConfident: true };
  return { mark: "o", isConfident: false };
}
