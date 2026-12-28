/* EmitJS 경계: HTTP 대신 방출된 Lean 함수를 직접 호출한다.
   방출물(kwordle-web.mjs·runtime.js·words.txt)은 scripts/emit-web.sh 가 public/emitjs/
   에 복사하는 정적 자산이다 — Vite 번들에 넣지 않고 런타임에 동적 import 하므로
   Lean 쪽을 다시 방출해도 프런트엔드 재빌드가 필요 없다. */

interface LeanStr { s: string }

interface LeanRuntime {
  lean_mk_string(s: string): unknown;
  lean_string_append(a: unknown, b: unknown): LeanStr;
  lean_mark_persistent(o: unknown): void;
}

interface LeanModule {
  initialize(): void;
  roots: Record<string, (...args: unknown[]) => unknown>;
}

let M: LeanModule | null = null;
let RT: LeanRuntime | null = null;
let dict: unknown = null;

/** 런타임 문자열은 바이트 우선(lazy UTF-16)이라 .s가 null일 수 있다 — 리터럴 빈 문자열과
 *  이어붙이면 lean_string_append가 내부적으로 디코드해 항상 .s가 채워진 새 객체를 돌려준다.
 *  (runtime.js의 디코더 S()는 export되지 않으므로 이 방법으로 우회한다.) */
function stringValue(obj: unknown): string {
  return RT!.lean_string_append(RT!.lean_mk_string(""), obj).s;
}

function callLean(path: string, req: unknown): unknown {
  switch (path) {
    case "/api/decompose": return M!.roots["wjsDecompose"](req);
    case "/api/find-word": return M!.roots["wjsFindWord"](dict, req);
    default: return M!.roots["wjsSuggest"](dict, req);
  }
}

/** index.html의 fetch 기반 api(path, body)와 같은 시그니처 — UI 쪽은 경계를 모른다. */
export async function api<T>(path: string, body: unknown): Promise<T> {
  const req = RT!.lean_mk_string(JSON.stringify(body));
  return JSON.parse(stringValue(callLean(path, req))) as T;
}

/** 메인 스레드가 막히기 전에 반드시 한 프레임 그려지도록 양보한다. 더블 rAF는 숨겨진
 *  탭에서 절대 안 오므로 타임아웃 안전망을 함께 건다 — 없으면 백그라운드 탭에서 로딩이
 *  영원히 멈춘 것처럼 보인다. */
export function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const fin = () => { if (!done) { done = true; resolve(); } };
    requestAnimationFrame(() => requestAnimationFrame(fin));
    setTimeout(fin, 60);
  });
}

export interface BootProgress {
  phase(text: string): void;
  /** frac: 0..1 이면 확정 진행률, null이면 불확정(셔틀 애니메이션) */
  progress(frac: number | null): void;
}

async function readWithProgress(res: Response, cb: BootProgress): Promise<string> {
  const gz = !!res.headers.get("content-encoding");
  const len = Number(res.headers.get("content-length") || 0);
  // 압축 전송이면 content-length는 압축 크기라 신뢰할 수 없다(GitHub Pages는 text/plain을
  // gzip한다) — 이 경우 확정 진행률을 포기하고 대략 받은 용량만 문구로 보여 준다.
  const determinate = len > 0 && !gz;
  cb.progress(determinate ? 0 : null);
  if (!res.body) return res.text(); // 스트림 미지원 환경 폴백
  const reader = res.body.getReader();
  const dec = new TextDecoder("utf-8");
  const parts: string[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.byteLength;
    parts.push(dec.decode(value, { stream: true }));
    if (determinate) cb.progress(Math.min(got / len, 0.99));
    else cb.phase(`사전을 내려받는 중… ${(got / 1048576).toFixed(1)} MB`);
  }
  parts.push(dec.decode());
  if (determinate) cb.progress(1);
  return parts.join("");
}

/** 부팅 시퀀스 전체: 방출 모듈 로드 → 사전 다운로드 → 사전 구축.
 *  성공하면 이후 api() 호출이 유효해지고, 푸터에 넣을 안내 문구를 돌려준다. */
export async function bootLean(cb: BootProgress): Promise<{ note: string }> {
  const t0 = performance.now();

  cb.phase("Lean 모듈을 준비하는 중…");
  await nextPaint();
  // 페이지 URL 기준 상대 경로로 풀어야 GitHub Pages의 /<repo>/ 하위 경로에서도 맞는다.
  const [m, rt] = await Promise.all([
    import(/* @vite-ignore */ new URL("./emitjs/kwordle-web.mjs", document.baseURI).href),
    import(/* @vite-ignore */ new URL("./emitjs/runtime.js", document.baseURI).href),
  ]);
  M = m as LeanModule;
  RT = rt as LeanRuntime;
  M.initialize();

  cb.phase("사전을 내려받는 중…");
  const res = await fetch(new URL("./emitjs/words.txt", document.baseURI));
  if (!res.ok) {
    throw new Error(`사전(words.txt)을 불러오지 못했습니다 (HTTP ${res.status}). 로컬이라면 scripts/emit-web.sh 를 먼저 실행하세요.`);
  }
  const text = await readWithProgress(res, cb);

  cb.phase("사전을 만드는 중… (36만 단어를 자모로 분해합니다. 잠깐 멈춘 것처럼 보일 수 있어요)");
  cb.progress(null);
  await nextPaint();
  dict = M.roots["wjsLoadDict"](RT.lean_mk_string(text));
  RT.lean_mark_persistent(dict); // UI가 계속 재사용 — 항상 공유 판정
  const n = M.roots["wjsDictSize"](dict) as number;
  if (!n) throw new Error("사전이 비어 있습니다. words.txt 를 다시 만들어 주세요.");

  const ms = Math.round(performance.now() - t0);
  return { note: `사전 ${n.toLocaleString("ko-KR")}개 단어를 브라우저 안에서 ${ms}ms 만에 로드했습니다.` };
}
