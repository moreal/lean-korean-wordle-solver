import { createSignal, onCleanup, onMount } from "solid-js";
import { nextPaint } from "~/lib/lean";
import { readScreenshot } from "~/lib/screenshot/load-screenshot";
import type { FailedReading } from "~/lib/screenshot/load-screenshot";
import type { Game } from "~/state/game";

const FAILURE_MESSAGES: Record<FailedReading["kind"], string> = {
  "no-board": "게임판을 찾지 못했습니다. 타일이 모두 보이는 스크린샷인지 확인하세요.",
  "incomplete-board": "가려지거나 잘린 타일이 있습니다. 게임판 전체가 보이게 다시 찍어 주세요.",
  "no-judged-row": "색이 정해진 줄이 없습니다. 단어를 한 번 이상 제출한 뒤 찍어 주세요.",
};

const isImage = (file: File) => file.type.startsWith("image/");

export function createScreenshotImport(game: Game, booted: () => boolean) {
  const [isReading, setIsReading] = createSignal(false);
  const [failure, setFailure] = createSignal<string | null>(null);

  async function importScreenshot(file: File) {
    setFailure(null);
    setIsReading(true);
    try {
      await nextPaint();
      const reading = await readScreenshot(file);
      if (reading.kind !== "board") {
        setFailure(FAILURE_MESSAGES[reading.kind]);
        return;
      }
      await game.startFromScreenshot(reading.board);
    } catch {
      setFailure("이미지를 열지 못했습니다. 다른 파일로 시도해 주세요.");
    } finally {
      setIsReading(false);
    }
  }

  function importPastedImage(event: ClipboardEvent) {
    const image = [...(event.clipboardData?.files ?? [])].find(isImage);
    if (!image || !booted() || isReading()) return;
    event.preventDefault();
    void importScreenshot(image);
  }

  onMount(() => {
    document.addEventListener("paste", importPastedImage);
    onCleanup(() => document.removeEventListener("paste", importPastedImage));
  });

  return { isReading, failure, importScreenshot, canImport: () => booted() && !isReading() };
}

export type ScreenshotImport = ReturnType<typeof createScreenshotImport>;
