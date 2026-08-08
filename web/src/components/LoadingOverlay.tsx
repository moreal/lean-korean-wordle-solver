import type { BootState } from "~/state/boot";

const LOAD_TILES: { ch: string; back: "s" | "b" }[] = [
  { ch: "ㅋ", back: "s" },
  { ch: "ㅗ", back: "b" },
  { ch: "ㄷ", back: "s" },
  { ch: "ㅡ", back: "s" },
  { ch: "ㄹ", back: "b" },
];

/** 부팅 스플래시. SSR(prerender)로 정적 HTML에 포함되므로 원본 emitjs.html처럼
 *  번들이 통째로 실패해도 이 화면 자체는 항상 보인다 — 그 경우의 오류 표시는
 *  entry-server의 인라인 클래식 스크립트(showBootError)가 같은 마크업을 조작한다. */
export function LoadingOverlay(props: { boot: BootState; ref?: (el: HTMLDivElement) => void }) {
  const boot = () => props.boot;
  const failed = () => !!boot().error();

  return (
    <div
      id="loading"
      class="load-overlay"
      classList={{ done: boot().fading() }}
      role="status"
      aria-live="polite"
      hidden={boot().hidden()}
      ref={props.ref}
    >
      <div class="load-tiles" classList={{ stopped: failed() }} aria-hidden="true">
        {LOAD_TILES.map((t, i) => (
          <div class="load-tile" style={`--i:${i}`}>
            <span class="face front">{t.ch}</span>
            <span class={`face back ${t.back}`}>{t.ch}</span>
          </div>
        ))}
      </div>
      <p class="load-phase" id="load-msg" role={failed() ? "alert" : undefined}>
        {failed() ? "불러오기에 실패했습니다" : boot().phase()}
      </p>
      <div
        class="load-bar"
        classList={{ indet: boot().progress() === null }}
        id="load-bar"
        role="progressbar"
        aria-valuemin="0"
        aria-valuemax="100"
        hidden={failed()}
      >
        <span
          class="load-bar-fill"
          id="load-bar-fill"
          style={{
            transform: boot().progress() === null
              ? undefined
              : `scaleX(${Math.max(0, Math.min(1, boot().progress()!))})`,
          }}
        />
      </div>
      <p class="hint">브라우저 안에서 Lean으로 컴파일된 솔버가 통째로 돌아갑니다. 서버는 없습니다.</p>

      <div id="load-error" class="load-error" hidden={!failed()}>
        <p class="msg error" id="load-error-msg">{boot().error()?.title ?? ""}</p>
        <details id="load-error-detail" hidden={!boot().error()?.detail}>
          <summary>자세한 오류</summary>
          <pre id="load-error-pre">{boot().error()?.detail ?? ""}</pre>
        </details>
        <button type="button" id="load-retry" onClick={() => location.reload()}>다시 시도</button>
      </div>

      {/* noscript 내용은 스크립트 활성 브라우저에서 원시 텍스트로 파싱되므로, 요소 자식으로
          두면 하이드레이션이 어긋난다 — innerHTML(정적 문자열)로 넣어 비교를 피한다. */}
      <noscript innerHTML={'<p class="msg error">이 데모는 JavaScript가 필요합니다.</p>'} />
    </div>
  );
}
