/// <reference types="@solidjs/start/env" />

interface Window {
  /** 하이드레이션 번들이 실행되기만 하면 참 — 인라인 워치독이 이 플래그를 본다 */
  __kwordleModuleStarted?: boolean;
  __kwordleWatchdog?: ReturnType<typeof setTimeout>;
  /** 부팅(사전 로드) 완료 — 인라인 unhandledrejection 핸들러가 이 플래그를 본다 */
  __kwordleBooted?: boolean;
  /** 인라인 클래식 스크립트가 정의 — 번들이 아예 실행되지 못했을 때의 오류 표시 경로 */
  showBootError?: (title: string, detail?: string) => void;
}
