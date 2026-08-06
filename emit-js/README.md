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

# 차등 테스트 (인터프리터/네이티브와 stdout 비교 — 기본·트램폴린 두 모드 모두)
./scripts/emitjs-difftest.sh

# 벤치마크 (변종들을 라운드로빈 교차 실행)
python3 scripts/emitjs-bench.py --reps 9 --stdin session.txt \
  "native=.lake/build/bin/kwordle data/words.txt" "node=node out/kwordle.mjs data/words.txt"
```

CLI 옵션: `--path dir`(olean 검색 경로) · `--root name`(도달성 루트, 기본 `main`) ·
`--out file` · `--runtime rel`(방출 파일이 import할 경로) · `--exe`(Node 자동 실행 에필로그) ·
`--trampoline`(상호 꼬리 재귀 평탄화 — 아래 「트램폴린 모드」).

## 구조

| 파일 | 역할 |
| --- | --- |
| `EmitJS/Driver.lean` | env 로드, IR 조회(모듈 `.ir` 파트 포함), 도달성 폐포, 닫힌 항 초기화 순서, 꼬리 호출 그래프·SCC, 출력 조립. 불안정한 컴파일러 내부 API와의 접촉면은 전부 여기에 격리 |
| `EmitJS/Emit.lean` | IR `Decl` → JS 방출기. 값 표현 3분법, RC 에뮬레이션, 조인 포인트 디스패치 루프, 자기 꼬리 재귀 흡수, 트램폴린 바운스 |
| `EmitJS/Externs.lean` | extern 해석 오버라이드 테이블 (현재 비어 있음 — 표준 엔트리로 전부 해결됨) |
| `runtime/runtime.js` | `lean_object` 대응 객체 모델, Nat/Int/USize(2^53 이하 Number·초과 BigInt 하이브리드), String(UTF-8 바이트 의미론), Array(RC=1 제자리 갱신), 클로저 apply, IO 스트림/파일(Node 동기), 브라우저 주입점(`set_host`) |

방출 예 (`count` — 자기 꼬리 재귀가 루프로 흡수되고, 비교 extern이 연산자로
인라인되고, dec가 호출 지점에 인라인된 실제 출력):

```js
function l_count(x_1, x_2) {
  while (true) {
    var x_3 = 0;
    var x_4 = x_1 == x_3 ? 1 : 0;
    switch (x_4) {
    case 1: {
      if (typeof x_1 === "object" && --x_1.rc === 0) RT.lean_free(x_1);
      return x_2;
    }
    default: {
      var x_5 = 1;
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
- **ctor는 고정 슬롯**: 플랜 §4.1의 `{t, rc, f: [fields]}` 대신 `{t, rc, n, f0, f1, …}`
  (객체+배열 2할당 → 1할당). `n`은 객체 필드 수(자식 순회 범위), 스칼라 usize/ssize
  슬롯은 `n` 이후 인덱스에 할당 시점 0으로 미리 채워 히든 클래스를 고정한다.
  가변 길이인 Array/ByteArray/클로저만 배킹 배열을 유지한다.
- **소형 extern은 방출 시점 인라인**: 비교·변환·비트 연산 등 한 줄짜리 extern은
  `RT.*` 호출 대신 연산자 식으로 방출한다 (`Externs.inlineJs?` — C에서 `lean.h`의
  `static inline`이 공짜로 받는 인라이닝의 대응물). dec도 카운터 감소를 호출 지점에
  인라인하고, rc가 0에 닿은 객체만 `RT.lean_free`로 들어간다.
  소형 extern 중 일부(배열 push/uset/fswap, Nat·USize 덧셈/뺄셈)는 **fast path +
  fallback** 꼴로 인라인한다: 흔한 경우(양쪽 Number이고 결과가 안전 범위, 배열 rc === 1)만
  방출하고 나머지는 같은 `RT.*` 함수로 넘긴다 — 가드만 맞으면 의미 일치가 자명하다.
- **fdecl 인트린식 오버라이드**: 기계 번역이 병목으로 측정된 stdlib 함수는 IR 본문 대신
  runtime.js의 네이티브 구현으로 위임한다 (`Externs.fdeclOverride`). extern과 같은 규약
  (owned 인자, 관찰 동작 일치)을 지켜야 하며 `T06Intrinsic` difftest가 감시한다.
  커버리지는 프로파일 주도 — 현재:
  - `IO.FS.Handle.lines` — 통읽기 + 분할, 줄마다 범위 지정 디코드 + UTF-8 바이트 뷰 부착
  - `Array.append._redArg` — Lean 정의(`bs.foldl push as`)의 원소별 fold + push를
    벌크 연산 하나로. 그 IR의 차용 추론(dst owned, src borrowed)에 맞춰야 한다
  - `String.Slice.trimAscii` — skipWhile/revSkipWhile의 중간 Slice 없이 바이트 직접 훑기

## 트램폴린 모드 (`--trampoline`)

JS에는 꼬리 호출 제거가 없다. 자기 꼬리 재귀는 방출기가 루프로 흡수하지만
(`파라미터 재대입 + continue`), **상호** 꼬리 재귀는 프레임을 쌓아 Node 기본 스택에서
깊이 약 6,000에 `Maximum call stack size exceeded`로 죽는다. `--trampoline`은 그 사슬을
평탄화한다.

- **대상은 꼬리 호출 그래프에서 사이클에 놓인 함수뿐이다.** 사이클 밖의 꼬리 호출은
  SCC DAG를 따라 내려가기만 해서 스택 깊이가 함수 개수로 상수 한정되므로 건드리지 않는다.
  사이클이 없는 프로그램에서는 방출 결과가 **바이트 단위로 동일**하다 (솔버가 그렇다).
- 대상 함수는 생 본체 `_tc_l_f`(바운스를 반환할 수 있다)와 래퍼 `l_f`(바운스를 소진하는
  루프)로 쪼개져 나간다. 바깥(비-꼬리 호출·`pap`·export)은 전부 래퍼를 부르므로 생 본체는
  래퍼의 루프에서만 호출되고, 바운스 표식이 Lean 값 자리로 새지 않는다.
- 바운스는 **인자 슬롯 + 작은 정수 id**로 싣는다 (할당 없음). 래퍼는 그 id로 `switch`해
  같은 SCC 멤버를 **직접** 호출한다 — 함수 참조를 슬롯에 넣고 간접 호출하면 호출 지점이
  megamorphic이라 측정상 1.8배 느렸다. SCC가 8개를 넘으면 케이스 폭발을 피해
  `__tcfns[id](…)` 간접 호출로 폴백한다.
- **소유권**: IR의 꼬리 호출은 대개 `let x := fap c ys; dec ys…; ret x` 꼴이다 (빌린
  파라미터라 호출자가 뒤에서 dec한다). 바운스는 호출자 프레임을 없애므로 이 dec를 앞으로
  끌어올리는데, rc가 0에 닿는 경우만은 다르다 — callee가 빌려 쓰는 동안 객체가 죽으면
  안 되므로 rc를 1로 남기고 해제만 체인 끝(래퍼)으로 미룬다(`__tcd`). 체인 도중 rc가
  옳은 값보다 작아지는 일이 없으므로 in-place 갱신 판정이 틀리지 않는다.
  대신 그런 인자가 깊은 체인에서 계속 나오면 지연 목록이 깊이에 비례해 자란다
  (스택을 힙으로 옮기는 셈 — `T07Trampoline`의 `readA`가 이 경로를 탄다).
- 성능(M1 Max, Node 22, `scripts/emitjs-bench.py`·`tests/emitjs/bench/TrampBench.lean`):
  바운스 자체는 일반 호출과 같거나 조금 빠르다 — 깊이 4000짜리 상호 재귀 1600만 호출이
  107ms → 103ms. 대신 래퍼 진입 비용이 붙어 **얕고 잦은 호출은 ~8% 손해**다
  (깊이 2를 200만 번: 86ms → 93ms). 깊이 한계는 6,050 → 5천만 이상(0.5초).
  솔버는 사이클이 없어 방출이 동일하므로 차이가 없다.

## 한계 (phase 5 후보)

- `Task`/스레드, `struct`/`union` IRType, `reset`/`reuse` 미지원 (플랜의 비목표 — 마주치면 즉시 에러)
- 네이티브 대비 ~2.2× (솔버 세션 0.34s → 0.74s, Node). 한때 ~9×였던 것을
  (1) dec의 자식 재귀 감소 + C ABI 소유권 규약(rc===1 fast path 복원),
  (2) Nat/Int/USize 하이브리드 표현(2^53 이하 Number), (3) 공유 TextEncoder/Decoder·
  무할당 UTF-8 경로, (4) 파일 입력·extract의 UTF-8 바이트 캐시 전파(zero-copy 뷰),
  (5) 소형 extern·dec 인라인, (6) fdecl 인트린식(`Handle.lines`, `Array.append`,
  `Slice.trimAscii`), (7) ctor 고정 슬롯(할당 반감)으로 줄였다.
  남은 격차는 대부분 순수 함수형 할당 패턴의 GC 비용 (프로파일상 GC ~29%, `lean_free` ~10%).
  측정해 보고 **버린** 것들도 남겨 둔다 — 재시도 비용이 크다:
  - Lean Array를 `class extends Array`로 (할당 3→2): 배열에 이름 있는 프로퍼티가 붙으면
    느려져 **3.3배 손해**
  - 소형 ctor를 공통 슬롯 수까지 패딩해 `lean_free`의 히든 클래스를 통일: IC 이득과
    메모리 증가가 상쇄돼 **차이 없음** (5종 → 1종이면 프로브 6.4ns → 2.8ns이지만,
    `lean_free`의 실제 비용은 대부분 캐시 미스라 지배적이지 않다)
  - 조인 포인트 디스패치(`while(true) switch(__b)`)를 구조화 루프로: 마이크로벤치 7%,
    실제 기여 ~1% — 방출기 복잡도에 비해 이득 없음
  - `lean_free`의 순회 스택을 전역 재사용으로: 스택 할당은 호출 4.69M회 중 388k회뿐이라
    **차이 없음** (대신 최대 깊이가 배열 길이만큼 커져 유지 비용만 생긴다)
- 해시가 C 런타임과 다르다 (`lean_string_hash`, `lean_uint64_mix_hash`) — HashMap
  순회 순서에 의존해 출력하는 프로그램은 네이티브와 diff가 날 수 있다
- `mk_user_error`의 cidx 18은 IOError.lean 정의 순서 하드코딩 — 툴체인 업 시 재확인
- 상호 꼬리 호출은 기본 모드에서 스택을 소모 (`--trampoline`이 필요, 위 참조).
  트램폴린을 켜도 **클로저를 통한 꼬리 호출**(`ap`/`lean_apply`)은 평탄화하지 않는다 —
  꼬리 호출 그래프가 클로저 너머를 보지 못한다
- `Float` 포매팅 등 일부 extern은 C와 출력이 다를 수 있음 (미사용 경로)
- IO는 동기 Node API 기준. 브라우저에서 파일 IO가 필요하면 `RT.set_host`로 주입
