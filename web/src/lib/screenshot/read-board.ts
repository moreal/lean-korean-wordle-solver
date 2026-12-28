import type { Mark } from "../types.ts";
import { classifyJamo } from "./classify-jamo.ts";
import { classifyMark } from "./classify-mark.ts";
import { findFlatRegions } from "./flat-regions.ts";
import type { FlatRegion } from "./flat-regions.ts";
import { extractGlyph } from "./glyph.ts";
import type { Glyph } from "./glyph.ts";
import { colorDistance } from "./pixels.ts";
import type { PixelImage, Rect, Rgb } from "./pixels.ts";
import { findTileGrid, hasMissingTile } from "./tile-grid.ts";

const MIN_TILE_SIDE_RATIO = 0.03;
const SAME_FILL_DISTANCE = 12;

export interface ReadTile {
  jamo: string;
  mark: Mark;
  isDoubtful: boolean;
}

export interface ReadRow {
  tiles: ReadTile[];
  bounds: Rect;
}

export type BoardReading =
  | { kind: "board"; columns: number; rows: ReadRow[] }
  | { kind: "no-board" }
  | { kind: "incomplete-board" }
  | { kind: "no-judged-row" };

interface TileWithGlyph {
  region: FlatRegion;
  glyph: Glyph | null;
}

const isWritten = (tile: TileWithGlyph): tile is { region: FlatRegion; glyph: Glyph } => tile.glyph !== null;

function backgroundColor(regions: FlatRegion[]): Rgb {
  return regions.reduce((largest, region) => (region.area > largest.area ? region : largest)).color;
}

function boundsOfRow(row: TileWithGlyph[]): Rect {
  const rects = row.map((tile) => tile.region.bounds);
  const left = Math.min(...rects.map((rect) => rect.left));
  const top = Math.min(...rects.map((rect) => rect.top));
  return {
    left,
    top,
    width: Math.max(...rects.map((rect) => rect.left + rect.width)) - left,
    height: Math.max(...rects.map((rect) => rect.top + rect.height)) - top,
  };
}

export function readBoard(image: PixelImage): BoardReading {
  const minTileArea = (image.width * MIN_TILE_SIDE_RATIO) ** 2;
  const regions = findFlatRegions(image, minTileArea / 2);
  const grid = findTileGrid(regions);
  if (!grid) return { kind: "no-board" };

  const rows = grid.rows.map((row) =>
    row.map((region): TileWithGlyph => ({ region, glyph: extractGlyph(image, region.bounds, region.color) })),
  );
  const unjudgedFills = [
    backgroundColor(regions),
    ...rows.flat().filter((tile) => !isWritten(tile)).map((tile) => tile.region.color),
  ];
  const isJudged = ({ region }: TileWithGlyph) =>
    unjudgedFills.every((fill) => colorDistance(fill, region.color) > SAME_FILL_DISTANCE);
  const judgedRows = rows.filter((row) => row.some(isWritten) && row.some(isJudged));

  if (judgedRows.length === 0) return { kind: "no-judged-row" };
  const judgedRegions = judgedRows.map((row) => row.map((tile) => tile.region));
  if (hasMissingTile(judgedRegions, grid.columns) || !judgedRows.flat().every(isWritten)) {
    return { kind: "incomplete-board" };
  }

  return {
    kind: "board",
    columns: grid.columns,
    rows: judgedRows.map((row) => ({
      bounds: boundsOfRow(row),
      tiles: row.filter(isWritten).map(({ region, glyph }) => {
        const { jamo, isConfident: isJamoConfident } = classifyJamo(glyph);
        const { mark, isConfident: isMarkConfident } = classifyMark(region.color);
        return { jamo, mark, isDoubtful: !isJamoConfident || !isMarkConfident };
      }),
    })),
  };
}
