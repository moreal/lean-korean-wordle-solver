import { ScreenshotButton } from "~/components/ScreenshotButton";
import type { ScreenshotImport } from "~/state/screenshot-import";

export function ScreenshotCard(props: { screenshots: ScreenshotImport }) {
  return (
    <section class="card" id="screenshot-card" aria-busy={props.screenshots.isReading() ? "true" : undefined}>
      <h2>스크린샷으로 시작하기</h2>
      <p class="hint">게임판이 보이는 스크린샷을 고르거나 붙여넣으면 기록이 자동으로 채워지고 다음 추천이 나옵니다.
        이미지는 이 브라우저 안에서만 읽고 어디로도 보내지 않습니다.</p>
      <ScreenshotButton screenshots={props.screenshots} label="스크린샷 고르기" />
      <p class="msg error" role="alert" hidden={!props.screenshots.failure()}>{props.screenshots.failure() ?? ""}</p>
    </section>
  );
}
