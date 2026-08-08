// @refresh reload
import { mount, StartClient } from "@solidjs/start/client";

// 인라인 워치독 해제 — 원본 emitjs.html 모듈 스크립트의 첫 두 줄과 같은 의미다.
window.__kwordleModuleStarted = true;
clearTimeout(window.__kwordleWatchdog);

mount(() => <StartClient />, document.getElementById("app")!);
