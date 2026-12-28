import type { FlatRegion } from "./flat-regions.ts";
import type { Rect } from "./pixels.ts";

const MIN_COLUMNS = 3;
const MIN_FILL_RATIO = 0.5;
const MAX_ASPECT = 1.25;
const SIZE_TOLERANCE = 0.15;
const ALIGNMENT_TOLERANCE = 0.25;
const MAX_ROW_PITCH = 1.6;

export interface TileGrid {
  columns: number;
  rows: FlatRegion[][];
}

const centerX = ({ left, width }: Rect) => left + width / 2;
const centerY = ({ top, height }: Rect) => top + height / 2;

function looksLikeTile({ bounds, area }: FlatRegion): boolean {
  const aspect = bounds.width / bounds.height;
  return (
    aspect <= MAX_ASPECT &&
    aspect >= 1 / MAX_ASPECT &&
    area >= bounds.width * bounds.height * MIN_FILL_RATIO
  );
}

function isSimilarSize(a: FlatRegion, b: FlatRegion): boolean {
  return (
    Math.abs(a.bounds.width - b.bounds.width) <= a.bounds.width * SIZE_TOLERANCE &&
    Math.abs(a.bounds.height - b.bounds.height) <= a.bounds.height * SIZE_TOLERANCE
  );
}

function groupIntoRows(tiles: FlatRegion[]): FlatRegion[][] {
  const rows: FlatRegion[][] = [];
  for (const tile of [...tiles].sort((a, b) => centerY(a.bounds) - centerY(b.bounds))) {
    const row = rows.at(-1);
    if (row && centerY(tile.bounds) - centerY(row[0].bounds) < tile.bounds.height / 2) row.push(tile);
    else rows.push([tile]);
  }
  return rows.map((row) => row.sort((a, b) => a.bounds.left - b.bounds.left));
}

function isAlignedTo(columns: FlatRegion[], tile: FlatRegion): boolean {
  return columns.some(
    (column) =>
      Math.abs(centerX(column.bounds) - centerX(tile.bounds)) <= tile.bounds.width * ALIGNMENT_TOLERANCE,
  );
}

const widestRow = (rows: FlatRegion[][]) =>
  rows.reduce((widest, row) => (row.length > widest.length ? row : widest), []);

function rowsOfLargestTiles(tiles: FlatRegion[]): FlatRegion[][] | null {
  const largestFirst = [...tiles].sort((a, b) => b.bounds.width - a.bounds.width);
  for (const reference of largestFirst) {
    const rows = groupIntoRows(tiles.filter((tile) => isSimilarSize(reference, tile)));
    if (widestRow(rows).length >= MIN_COLUMNS) return rows;
  }
  return null;
}

export function findTileGrid(regions: FlatRegion[]): TileGrid | null {
  const rows = rowsOfLargestTiles(regions.filter(looksLikeTile));
  if (!rows) return null;
  const columns = widestRow(rows);

  return {
    columns: columns.length,
    rows: rows.filter((row) => row.every((tile) => isAlignedTo(columns, tile))),
  };
}

export function hasMissingTile(rows: FlatRegion[][], columns: number): boolean {
  const hasMissingColumn = rows.some((row) => row.length < columns);
  const hasMissingRow = rows.slice(1).some((row, i) => {
    const pitch = centerY(row[0].bounds) - centerY(rows[i][0].bounds);
    return pitch > row[0].bounds.height * MAX_ROW_PITCH;
  });
  return hasMissingColumn || hasMissingRow;
}
