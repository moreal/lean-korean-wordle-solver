// @refresh reload
import { createHandler, StartServer } from "@solidjs/start/server";

/* 로딩 오버레이 전용 스타일 — 원본 emitjs.html과 같은 이유로 문서에 인라인한다:
   번들 CSS가 도착하기 전(혹은 영영 실패해도) 첫 페인트부터 스플래시가 보여야 한다. */
const OVERLAY_CSS = `
  .load-overlay {
    position: fixed; inset: 0; z-index: 50; background: var(--bg);
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: .9rem; padding: 1.5rem; text-align: center;
    transition: opacity .22s ease, transform .22s ease;
  }
  .load-overlay.done { opacity: 0; transform: scale(1.02); pointer-events: none; }

  .load-tiles { display: flex; gap: .3rem; }
  .load-tile {
    width: var(--tile); height: var(--tile); position: relative;
    transform-style: preserve-3d; perspective: 300px;
    animation: load-flip 2.4s cubic-bezier(.4,0,.2,1) infinite;
    animation-delay: calc(var(--i) * .11s);
  }
  .load-tiles.stopped .load-tile { animation-play-state: paused; }
  .load-tile .face {
    position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    font-size: 1.25rem; font-weight: 700; color: #fff; border-radius: .3rem;
    backface-visibility: hidden; -webkit-backface-visibility: hidden;
    will-change: transform; background: var(--o);
  }
  .load-tile .face.back { transform: rotateX(180deg); }
  .load-tile .face.back.s { background: var(--s); }
  .load-tile .face.back.b { background: var(--b); color: var(--on-b); }
  @keyframes load-flip {
    0%, 10%  { transform: rotateX(0deg); }
    30%, 55% { transform: rotateX(180deg); }
    75%, 100% { transform: rotateX(360deg); }
  }

  .load-phase { margin: 0; font-size: .95rem; }
  .load-bar {
    position: relative; width: min(20rem, 70vw); height: .35rem;
    background: var(--border); border-radius: 999px; overflow: hidden;
  }
  .load-bar-fill {
    position: absolute; inset: 0; background: var(--accent); border-radius: inherit;
    transform: scaleX(0); transform-origin: 0 50%; transition: transform .18s linear;
    will-change: transform;
  }
  .load-bar.indet .load-bar-fill {
    width: 35%; inset: 0 auto 0 0; transform: none; transition: none;
    animation: load-shuttle 1.15s cubic-bezier(.45,0,.55,1) infinite;
  }
  @keyframes load-shuttle { from { transform: translateX(-110%); } to { transform: translateX(400%); } }

  .load-error { display: flex; flex-direction: column; align-items: center; gap: .5rem; }
  .load-error pre { max-width: 22rem; max-height: 8rem; overflow: auto; text-align: left;
    font-size: .75rem; background: var(--card); border: 1px solid var(--border);
    border-radius: .4rem; padding: .5rem; }

  @media (prefers-reduced-motion: reduce) {
    .load-tile { animation: none; }
    .load-tile .face.back { display: none; }
    .load-tile .face.front { animation: load-dim 1.8s ease-in-out infinite; animation-delay: calc(var(--i) * .09s); }
    @keyframes load-dim { 0%, 100% { opacity: .5; } 50% { opacity: 1; } }
    .load-bar.indet .load-bar-fill { animation-duration: 2.2s; }
    .load-overlay { transition-duration: 1ms; }
  }
`;

/* 클래식(비모듈) 스크립트 — 하이드레이션 번들이 통째로 실패해도(404·파싱 오류 등)
   반드시 실행된다. 오버레이의 오류 표시는 전부 이 한 곳에 모아 둔다. 번들이 살아 있을
   때의 부팅 오류는 Solid 시그널로 같은 마크업을 그리므로 렌더링 결과는 하나다. */
const BOOT_GUARD_JS = `
"use strict";
window.showBootError = function (title, detail) {
  var box = document.getElementById("load-error");
  if (!box) return;
  var msg = document.getElementById("load-error-msg");
  if (msg) msg.textContent = title;
  var bar = document.getElementById("load-bar");
  if (bar) bar.hidden = true;
  var tiles = document.querySelector(".load-tiles");
  if (tiles) tiles.classList.add("stopped");
  var loadMsg = document.getElementById("load-msg");
  if (loadMsg) { loadMsg.textContent = "불러오기에 실패했습니다"; loadMsg.setAttribute("role", "alert"); }
  if (detail) {
    var pre = document.getElementById("load-error-pre");
    var details = document.getElementById("load-error-detail");
    if (pre) pre.textContent = String(detail);
    if (details) details.hidden = false;
  }
  box.hidden = false;
};
document.addEventListener("click", function (e) {
  if (e.target && e.target.id === "load-retry") location.reload();
});
// 리소스 로드 실패(모듈 404 등)는 버블링하지 않으므로 캡처 단계에서 잡는다.
window.addEventListener("error", function (e) {
  var t = e.target;
  if (t && t !== window && (t.tagName === "SCRIPT" || t.tagName === "LINK")) {
    window.showBootError("스크립트를 불러오지 못했습니다.", t.src || t.href || "");
  }
}, true);
window.addEventListener("unhandledrejection", function (e) {
  if (!window.__kwordleBooted) window.showBootError("초기화에 실패했습니다.", String(e.reason));
});
// 워치독: "번들이 실행되기라도 했는가"만 본다. entry-client 첫 줄에서 해제하므로 사전
// 다운로드 시간과 무관하다 — 오래된 브라우저의 모듈 미지원, 구문 오류 등을 잡아낸다.
window.__kwordleWatchdog = setTimeout(function () {
  if (!window.__kwordleModuleStarted) {
    window.showBootError("브라우저가 이 데모를 실행하지 못했습니다.",
      "ES 모듈을 지원하는 최신 브라우저가 필요합니다 (Chrome/Edge 61+, Firefox 60+, Safari 11+).");
  }
}, 10000);
`;

export default createHandler(() => (
  <StartServer
    document={({ assets, children, scripts }) => (
      <html lang="ko">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>한국어 자모 Wordle 솔버 — EmitJS (브라우저 네이티브 JS)</title>
          {/* Lean 방출물은 번들 밖 정적 자산이라 여기서 직접 예열한다(원본과 동일).
              상대 경로라 /<repo>/ 하위 경로 배포에서도 그대로 동작한다. */}
          <link rel="modulepreload" href="./emitjs/kwordle-web.mjs" />
          <link rel="modulepreload" href="./emitjs/runtime.js" />
          <link rel="preload" href="./emitjs/words.txt" as="fetch" crossorigin="" />
          <style innerHTML={OVERLAY_CSS} />
          {assets}
        </head>
        <body>
          <div id="app">{children}</div>
          <script innerHTML={BOOT_GUARD_JS} />
          {scripts}
        </body>
      </html>
    )}
  />
));
