import assert from "node:assert/strict";
import { test } from "node:test";
import { pixelAt } from "../src/lib/screenshot/pixels.ts";
import type { PixelImage, Rect, Rgb } from "../src/lib/screenshot/pixels.ts";
import { readBoard } from "../src/lib/screenshot/read-board.ts";
import type { ReadRow } from "../src/lib/screenshot/read-board.ts";
import { readUnfilteredRgbPng } from "./read-png.ts";

function mapPixels(image: PixelImage, transform: (color: Rgb, x: number, y: number) => Rgb): PixelImage {
  const data = new Uint8ClampedArray(image.data);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) data.set(transform(pixelAt(image, x, y), x, y), (y * image.width + x) * 4);
  }
  return { ...image, data };
}

function paint(image: PixelImage, area: Rect, color: Rgb): PixelImage {
  const isInside = (x: number, y: number) =>
    x >= area.left && x < area.left + area.width && y >= area.top && y < area.top + area.height;
  return mapPixels(image, (original, x, y) => (isInside(x, y) ? color : original));
}

const summarize = (row: ReadRow) => [
  row.tiles.map((tile) => tile.jamo).join(""),
  row.tiles.map((tile) => tile.mark).join(""),
];

function readRows(image: PixelImage) {
  const reading = readBoard(image);
  assert.equal(reading.kind, "board");
  return reading.kind === "board" ? reading.rows : [];
}

const DARK_BACKGROUND: Rgb = [32, 32, 32];
const SECOND_ROW_THIRD_TILE: Rect = { left: 340, top: 346, width: 100, height: 100 };

test("reads judged rows and skips the row still being typed", () => {
  const rows = readRows(readUnfilteredRgbPng("dark-board"));
  assert.deepEqual(rows.map(summarize), [
    ["ㅋㅓㅌㅡㄴ", "oobos"],
    ["ㅂㅕㄹㅏㄱ", "obsoo"],
    ["ㄱㅠㅊㅣㄱ", "sosbo"],
  ]);
  assert.ok(rows.every((row) => row.tiles.every((tile) => !tile.isDoubtful)));
});

test("reads the board and ignores the keyboard below it", () => {
  const rows = readRows(readUnfilteredRgbPng("light-board-with-keyboard"));
  assert.deepEqual(rows.map(summarize), [
    ["ㅈㅏㅇㄷㅗㄱ", "ooboos"],
    ["ㅎㅑㅇㅅㅣㄴ", "oosobo"],
    ["ㅍㅗㄱㅍㅜㅇ", "obbosb"],
    ["ㅇㅛㄱㅅㅣㅁ", "ssosso"],
  ]);
  assert.ok(rows.every((row) => row.tiles.every((tile) => !tile.isDoubtful)));
});

test("prefers one judged row over a larger group of keyboard keys", () => {
  const board = readUnfilteredRgbPng("light-board-with-keyboard");
  const onlyFirstRow = paint(board, { left: 0, top: 276, width: board.width, height: 624 }, [255, 255, 255]);
  assert.deepEqual(readRows(onlyFirstRow).map(summarize), [["ㅈㅏㅇㄷㅗㄱ", "ooboos"]]);
});

test("flags a tile whose color is not gray, yellow or green", () => {
  const blueInsteadOfGreen = mapPixels(readUnfilteredRgbPng("dark-board"), ([red, green, blue]) =>
    green > red + 20 ? [red, blue, green] : [red, green, blue],
  );
  const [firstRow] = readRows(blueInsteadOfGreen);
  assert.deepEqual(firstRow.tiles.map((tile) => tile.isDoubtful), [false, false, false, false, true]);
});

test("flags a glyph that is not one of the 24 basic jamo", () => {
  const { left, top } = SECOND_ROW_THIRD_TILE;
  const crossedOut = paint(readUnfilteredRgbPng("dark-board"), { left: left + 25, top: top + 48, width: 50, height: 5 }, [26, 26, 26]);
  const doubts = readRows(crossedOut)[1].tiles.map((tile) => tile.isDoubtful);
  assert.deepEqual(doubts, [false, false, true, false, false]);
});

test("refuses a board with a covered tile", () => {
  const covered = paint(readUnfilteredRgbPng("dark-board"), SECOND_ROW_THIRD_TILE, DARK_BACKGROUND);
  assert.equal(readBoard(covered).kind, "incomplete-board");
});

test("reports a board without judged rows", () => {
  const onlyUnjudgedRows = paint(
    readUnfilteredRgbPng("dark-board"),
    { left: 0, top: 200, width: 780, height: 372 },
    DARK_BACKGROUND,
  );
  assert.equal(readBoard(onlyUnjudgedRows).kind, "no-judged-row");
});

test("reports an image without a board", () => {
  const blank = mapPixels(readUnfilteredRgbPng("dark-board"), () => DARK_BACKGROUND);
  assert.equal(readBoard(blank).kind, "no-board");
});
