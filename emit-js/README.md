# emit-js — Lean 4 → JavaScript 백엔드

[EMIT_JS_PLAN.md](../EMIT_JS_PLAN.md)의 구현. 컴파일러 포크 없이 **독립 Lake 패키지**로,
`.olean`에 저장된 컴파일러 IR(`Lean.Compiler.IR`)을 읽어 실행 가능한 ESM JavaScript를 방출한다.

```
.lean → (lake build) → .olean/.ir → emitjs → out.mjs ──┐
                                    runtime.js ────────┴→ Node / 브라우저
```

## 사용법

```sh
cd emit-js && lake build emitjs      # 방출기 빌드 (1회)

# CLI 솔버 → Node
emit-js/.lake/build/bin/emitjs --path .lake/build/lib/lean \
  --root main --out out/kwordle.mjs --exe Main
cp emit-js/runtime/runtime.js out/
node out/kwordle.mjs data/words.txt

# 브라우저 데모 (WebJS.lean의 순수 JSON API를 export)
./scripts/emit-web.sh
(cd web && python3 -m http.server 8000)   # → http://localhost:8000/emitjs.html

# 차등 테스트 (인터프리터/네이티브와 stdout 비교)
./scripts/emitjs-difftest.sh
```

CLI 옵션: `--path dir`(olean 검색 경로) · `--root name`(도달성 루트, 기본 `main`) ·
`--out file` · `--runtime rel`(방출 파일이 import할 경로) · `--exe`(Node 자동 실행 에필로그).

## 구조

| 파일 | 역할 |
| --- | --- |
| `EmitJS/Driver.lean` | env 로드, IR 조회(모듈 `.ir` 파트 포함), 도달성 폐포, 닫힌 항 초기화 순서, 출력 조립. 불안정한 컴파일러 내부 API와의 접촉면은 전부 여기에 격리 |
| `EmitJS/Emit.lean` | IR `Decl` → JS 방출기. 값 표현 3분법, RC 에뮬레이션, 조인 포인트 디스패치 루프, 자기 꼬리 재귀 흡수 |
| `EmitJS/Externs.lean` | extern 해석 오버라이드 테이블 (현재 비어 있음 — 표준 엔트리로 전부 해결됨) |
| `runtime/runtime.js` | `lean_object` 대응 객체 모델, Nat/Int/USize(2^53 이하 Number·초과 BigInt 하이브리드), String(UTF-8 바이트 의미론), Array(RC=1 제자리 갱신), 클로저 apply, IO 스트림/파일(Node 동기), 브라우저 주입점(`set_host`) |

방출 예 (`count` — 자기 꼬리 재귀가 루프로 흡수된 실제 출력):

```js
function l_count(x_1, x_2) {
  while (true) {
    var x_3 = 0n;
    var x_4 = RT.lean_nat_dec_eq(x_1, x_3);
    switch (x_4) {
    case 1: {
      if (typeof x_1 === "object") x_1.rc--;
      return x_2;
    }
    default: {
      var x_5 = 1n;
      var x_6 = RT.lean_nat_sub(x_1, x_5);
      ...
      x_1 = x_6; x_2 = x_7;
      continue;
```

## 플랜과 다른 점

- **단일 파일 방출**: 플랜 §4.8은 모듈당 1파일이지만, 루트에서 도달 가능한 decl만 모아
  한 파일로 방출한다. stdlib 전체가 아니라 실제 쓰는 것만 나가고(솔버 CLI 기준 329개),
  죽은 코드의 미지원 구성요소로 방출이 깨지지 않는다.
- **미해결 extern은 호출 시점 throw**: §4.7은 로드 시점 실패지만, 해석된 심볼의 존재 검증은
  로드 시점(`RT.__check`)에 하고, 해석 자체가 실패한 extern만 호출 시점 `RT.__missing` throw로
  낮췄다. 방출 시점 매니페스트가 어차피 전체 목록을 보여준다.
- **v4.31 사정**: 새 코드젠(LCNF)이 IR을 만들고 EmitC도 LCNF 쪽으로 이동했지만,
  구 IR(`Lean.IR.Decl`)은 여전히 생성·저장된다. 단, 모듈 시스템을 쓰는 코어 모듈의 IR 본문은
  `.olean` 본체가 아닌 별도 `.ir` 파트에 있다 — `importModules`의 기본
  `level := .private`가 이를 로드하므로, 인터프리터와 같은 순서(`getModuleIREntries` →
  `getModuleEntries`)로 검색해 stdlib 본문까지 얻는다.

## 한계 (phase 5 후보)

- `Task`/스레드, `struct`/`union` IRType, `reset`/`reuse` 미지원 (플랜의 비목표 — 마주치면 즉시 에러)
- 네이티브 대비 ~2.5× (솔버 세션 0.46s → 1.16s, Node). 한때 ~9×였던 것을
  (1) dec의 자식 재귀 감소 + C ABI 소유권 규약(rc===1 fast path 복원),
  (2) Nat/Int/USize 하이브리드 표현(2^53 이하 Number), (3) 공유 TextEncoder/Decoder·
  무할당 UTF-8 경로로 줄였다. 남은 격차는 대부분 순수 함수형 할당 패턴의 GC 비용
- 상호 꼬리 호출은 스택을 소모 (트램폴린 모드 미구현)
- `Float` 포매팅 등 일부 extern은 C와 출력이 다를 수 있음 (미사용 경로)
- IO는 동기 Node API 기준. 브라우저에서 파일 IO가 필요하면 `RT.set_host`로 주입
