import type { Rect } from "./pixels.ts";
import { readBoard } from "./read-board.ts";
import type { BoardReading, ReadTile } from "./read-board.ts";

const MAX_IMAGE_WIDTH = 1200;
const ROW_PREVIEW_WIDTH = 480;

export interface ScreenshotBoard {
  columns: number;
  rows: { tiles: ReadTile[]; imageUrl: string }[];
}

export type FailedReading = Exclude<BoardReading, { kind: "board" }>;
export type ScreenshotReading = { kind: "board"; board: ScreenshotBoard } | FailedReading;

function drawScaled(source: CanvasImageSource, area: Rect, maxWidth: number) {
  const scale = Math.min(1, maxWidth / area.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(area.width * scale);
  canvas.height = Math.round(area.height * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("2D canvas is unavailable");
  context.imageSmoothingQuality = "high";
  context.drawImage(source, area.left, area.top, area.width, area.height, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

export async function readScreenshot(file: Blob): Promise<ScreenshotReading> {
  const bitmap = await createImageBitmap(file);
  const wholeImage = { left: 0, top: 0, width: bitmap.width, height: bitmap.height };
  const { canvas, context } = drawScaled(bitmap, wholeImage, MAX_IMAGE_WIDTH);
  bitmap.close();

  const reading = readBoard(context.getImageData(0, 0, canvas.width, canvas.height));
  if (reading.kind !== "board") return reading;
  return {
    kind: "board",
    board: {
      columns: reading.columns,
      rows: reading.rows.map(({ tiles, bounds }) => ({
        tiles,
        imageUrl: drawScaled(canvas, bounds, ROW_PREVIEW_WIDTH).canvas.toDataURL("image/jpeg"),
      })),
    },
  };
}
