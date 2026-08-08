import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import { solidStart } from "@solidjs/start/config";

export default defineConfig({
  // 하위 경로 배포(GitHub Pages /<repo>/)는 vite base 대신 scripts/postbuild.mjs 의
  // 상대 경로 변환으로 해결한다 — SolidStart 2.0 SSR manifest가 base를 무시하기 때문.
  plugins: [solidStart(), nitro()],
  // 단일 페이지를 prerender한 정적 사이트로 빌드한다(GitHub Pages 배포).
  // 로딩 오버레이·워치독이 담긴 완성 HTML이 JS 도착 전에 먼저 그려져야 하므로
  // SPA가 아니라 SSR + prerender여야 한다.
  //
  // preset은 일부러 지정하지 않는다: nitro v3의 Vite 빌더는 static 계열 프리셋에서
  // 마지막 서버 번들 단계가 통째로 깨진다(https://github.com/nitrojs/nitro/pull/4509,
  // "rolldownOptions.input should not be an html file"). 기본 프리셋으로 두면
  // prerender가 .output/public 에 완전한 정적 사이트를 만들고, 함께 생기는 노드 서버
  // 번들(.output/server)은 배포에서 그냥 무시하면 된다. PR 머지 후 "static"으로 바꿀 것.
  nitro: {
    prerender: { routes: ["/"] },
  },
});
