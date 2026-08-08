// prerender된 index.html의 번들 자산 참조를 상대 경로로 바꾼다.
//
// SolidStart 2.0의 prod SSR manifest는 자산 URL을 `join("/", file)`로 하드코딩해
// vite `base`를 무시한다 (dist/server/manifest/prod-ssr-manifest.js). GitHub Pages의
// /<repo>/ 하위 경로 배포가 이대로는 깨지므로, 루트 절대 참조(/_build/…)를 상대
// 참조(./_build/…)로 바꿔 어느 경로에 배포해도 동작하게 한다 — 원본 데모의
// "전부 상대 경로" 방침과 같다. 나머지 자산(emitjs/…)은 이미 상대 경로다.
// 업스트림이 base를 지원하게 되면 이 스크립트는 지워도 된다.
import { readFileSync, writeFileSync } from "node:fs";

const path = new URL("../.output/public/index.html", import.meta.url);
const html = readFileSync(path, "utf8");
const out = html.replaceAll('src="/_build/', 'src="./_build/').replaceAll('href="/_build/', 'href="./_build/');
if (out === html) {
  console.warn("postbuild: /_build 참조가 없습니다 — 업스트림이 바뀌었는지 확인하세요");
} else {
  writeFileSync(path, out);
  console.log("postbuild: index.html 자산 참조를 상대 경로로 변환했습니다");
}
