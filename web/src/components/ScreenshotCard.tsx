import { createSignal, onCleanup, onMount } from "solid-js";
import { nextPaint } from "~/lib/lean";
import { readScreenshot } from "~/lib/screenshot/load-screenshot";
import type { FailedReading } from "~/lib/screenshot/load-screenshot";
import { reveal } from "~/lib/viewport";
import type { Game } from "~/state/game";

const FAILURE_MESSAGES: Record<FailedReading["kind"], string> = {
  "no-board": "게임판을 찾지 못했습니다. 타일이 모두 보이는 스크린샷인지 확인하세요.",
  "incomplete-board": "가려지거나 잘린 타일이 있습니다. 게임판 전체가 보이게 다시 찍어 주세요.",
  "no-judged-row": "색이 정해진 줄이 없습니다. 단어를 한 번 이상 제출한 뒤 찍어 주세요.",
};

const isImage = (file: File) => file.type.startsWith("image/");

export function ScreenshotCard(props: { game: Game; booted: () => boolean }) {
  const [isReading, setIsReading] = createSignal(false);
  const [failure, setFailure] = createSignal<string | null>(null);
  let fileInput!: HTMLInputElement;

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
      await props.game.startFromScreenshot(reading.board);
      reveal(document.getElementById("hist-card"), "start");
    } catch {
      setFailure("이미지를 열지 못했습니다. 다른 파일로 시도해 주세요.");
    } finally {
      setIsReading(false);
    }
  }

  function importPastedImage(event: ClipboardEvent) {
    const image = [...(event.clipboardData?.files ?? [])].find(isImage);
    if (!image || !props.booted() || isReading()) return;
    event.preventDefault();
    void importScreenshot(image);
  }

  onMount(() => {
    document.addEventListener("paste", importPastedImage);
    onCleanup(() => document.removeEventListener("paste", importPastedImage));
  });

  return (
    <section class="card" id="screenshot-card" aria-busy={isReading() ? "true" : undefined}>
      <h2>스크린샷으로 채우기</h2>
      <p class="hint" id="screenshot-hint">{props.game.state.started
        ? "새 스크린샷을 고르거나 붙여넣으면 지금 기록을 그 내용으로 바꿉니다."
        : "게임판이 보이는 스크린샷을 고르거나 붙여넣으면 기록이 자동으로 채워지고 다음 추천이 나옵니다. 이미지는 이 브라우저 안에서만 읽고 어디로도 보내지 않습니다."}</p>
      <button
        type="button"
        id="screenshot-open"
        aria-describedby="screenshot-hint"
        disabled={!props.booted() || isReading()}
        onClick={() => fileInput.click()}
      >{isReading() ? "스크린샷을 읽는 중…" : "스크린샷 고르기"}</button>
      <input
        type="file"
        id="screenshot"
        accept="image/*"
        hidden
        ref={fileInput}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) void importScreenshot(file);
        }}
      />
      <p class="msg error" role="alert" hidden={!failure()}>{failure() ?? ""}</p>
    </section>
  );
}
