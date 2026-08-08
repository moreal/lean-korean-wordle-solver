# EmitJS 설계 문서 — Lean 4 → JavaScript 백엔드

> 상태: **phase 0–4 구현 완료** (2026-08-03) — [`emit-js/`](emit-js/README.md) 참조.
> 솔버가 Node에서 네이티브와 동일 출력으로 동작하고(차등 테스트 `scripts/emitjs-difftest.sh`),
> 브라우저 데모(`scripts/emit-web.sh` → `web/`의 SolidStart 앱)까지 포함.
> 구현이 플랜과 갈라진 지점은 emit-js/README.md의 「플랜과 다른 점」에 기록.
>
> 초안: 2026-08-02
> 최종 데모 목표: 이 저장소의 한국어 워들 솔버를 브라우저에서 네이티브 JS로 실행하기

## 1. 목표와 범위

**목표**

- Lean 4 컴파일러의 IR(`Lean.Compiler.IR`)을 소비하여 실행 가능한 JavaScript(ESM)를 방출하는 백엔드를 만든다.
- 컴파일러 포크 없이 **독립 Lake 패키지**로 시작한다 (lean-gccjit 방식).
- IR 구성요소별 번역은 EmitC/EmitLLVM의 구조를 그대로 따른다 (검증된 뼈대의 재사용).
- Node.js와 브라우저 양쪽에서 동작하는 산출물을 만든다.

**비목표 (phase 1 기준)**

- `Task`/멀티스레딩 지원 (Web Worker 매핑은 추후 과제)
- `struct`/`union` IRType 지원 (EmitLLVM도 `panic!`인 채로 병합되었다 — 같은 순서를 따른다)
- 성능 극대화. 정확성 우선, 최적화는 phase 5.
- WASM 직접 방출 (JS가 안정되면 WasmGC 타겟을 별도 문서로 검토)

## 2. 배경: 백엔드가 붙는 자리

```
.lean → Syntax → Expr → LCNF → IR ─┬→ EmitC   → C → clang → 네이티브 (기본)
                                   ├→ EmitLLVM → .bc → 네이티브 (bollu, 실험 기능)
                                   └→ EmitJS  → .mjs + runtime.js   ← 이 문서
```

IR은 증명·타입이 소거되고 boxing과 참조 카운팅 명령까지 명시된 저수준 표현이므로,
백엔드는 "IR 명령 → JS 코드 조각"의 기계적 번역과 **런타임 대응물 제공**만 책임진다.
EmitLLVM 분석에서 얻은 핵심 교훈이 그대로 적용된다:

1. 백엔드의 뼈대는 작다 — 진입점 하나, 해시맵 두 개짜리 상태, IR 생성자별 방출 함수.
2. 진짜 문제는 런타임 전달이다 — EmitLLVM의 `lean.h.bc`에 해당하는 것이 우리의 `runtime.js`.
3. 부분 구현으로 시작해도 된다.

## 3. 아키텍처 개요

```
┌─ emit-js (Lake 패키지) ──────────────────────────────┐
│  Driver.lean    : .olean 로드, IR 선언 수집, 순서 결정  │
│  EmitJS.lean    : IR → JS 문자열 방출 (EmitC 구조 복제) │
│  Mangle.lean    : Lean 이름 → JS 식별자                │
└──────────────────────────────────────────────────────┘
                    ↓ 방출
┌─ 산출물 ─────────────────────────────────────────────┐
│  out/Module.mjs : 모듈별 함수 + init 함수              │
│  runtime.js     : lean_object 표현, Nat/String/Array, │
│                   closure/apply, RC, IO, extern 구현   │
└──────────────────────────────────────────────────────┘
```

### 3.1 IR을 얻는 방법

컴파일러를 **라이브러리로 import**한다. 드라이버는 `lean_exe`로:

1. `Lean.importModules`로 타겟 모듈(예: `KoreanWordle`)의 환경을 로드한다.
2. 환경 확장에서 IR `Decl`들을 꺼낸다 — 현재 모듈은 `Lean.IR.getDecls`,
   의존 모듈은 `findEnvDecl` 계열. *(정확한 API는 EmitC.lean에서 재확인 — 스케치)*
3. 의존성 순서대로 모듈별 JS를 방출한다.

```lean
-- 스케치: 정확한 API는 src/Lean/Compiler/IR/EmitC.lean 참조
import Lean.Compiler.IR
open Lean IR

def emitDecl (d : Decl) : String :=
  match d with
  | .fdecl f xs ty body _ => emitFn f xs ty body    -- FnBody 재귀 순회
  | .extern f xs ty ext   => emitExternBinding f ext -- runtime.js 심볼에 연결
```

**대안(기각, phase 1)**: EmitLLVM처럼 포크에 `@[export lean_ir_emit_js]`를 추가하고
`shell.cpp`에서 호출. 업스트림 제안 단계에서 다시 고려한다.

### 3.2 방출기의 상태 (EmitLLVM 구조의 이식)

```lean
structure Context where
  env     : Environment
  modName : Name
  jpMap   : JPParamsMap := {}

structure State where
  var2js : Std.HashMap VarId String      -- IR 변수 → JS 변수 이름
  jp2lbl : Std.HashMap JoinPointId Label -- 조인 포인트 → 방출 전략(§4.6)

abbrev M := StateRefT State (ReaderT Context (ExceptT String Id))
```

## 4. 핵심 설계 결정

### 4.1 값 표현 (IRType → JS)

| IRType | JS 표현 | 비고 |
|---|---|---|
| `uint8/16/32`, `float`, `float32` | `Number` | 산술 후 `& 0xFF` 등으로 랩어라운드 유지 |
| `uint64` | `BigInt` | 해시 믹싱이 2^53을 넘나들어 하이브리드의 분기 비용만 남는다 |
| `usize` | 하이브리드 (§4.2) | 배열 인덱스는 사실상 전부 `Number` fast path |
| `object`, `tobject`, `tagged` | 아래 3분법 | `lean_object*`에 대응 |
| `erased`, `void` | `0` (더미) | |
| `struct`, `union` | 미지원 — 명확한 에러 | EmitLLVM과 동일한 출발점 |

**객체의 3분법.** C 런타임은 태그드 포인터로 스칼라/객체를 구분한다.
JS에서는 `typeof`가 그 역할을 한다:

| Lean 값 | JS 값 | 판별 |
|---|---|---|
| 필드 없는 생성자 (`Bool.true`, `List.nil`), 박싱된 작은 스칼라, `Nat`/`Int` ≤ 2^53-1 | `Number` (cidx 또는 값) | `typeof x === "number"` |
| `Nat`/`Int` 2^53-1 초과 | `BigInt` | `typeof x === "bigint"` |
| 힙 생성자 객체 | `{ t, rc, f }` | `typeof x === "object"` |

```js
// 힙 생성자 객체 (runtime.js)
// t: 생성자 인덱스(cidx), rc: 참조 카운트(§4.4), f: 필드 슬롯 배열
function lean_alloc_ctor(tag, numFields) { return { t: tag, rc: 1, f: new Array(numFields) }; }
function lean_obj_tag(x) { return typeof x === "object" ? x.t : Number(x); }
```

`sset`/`sproj`의 바이트 오프셋은 JS에서 의미가 없으므로, **생성자별 레이아웃 표**
(offset → `f` 슬롯 인덱스)를 방출 시점에 계산해 정적으로 해소한다.

### 4.2 Nat / Int

**하이브리드 (phase 5에서 구현됨)**: C 런타임의 "작은 수는 태그드 포인터, 큰 수는 GMP"
이중 표현에 대응해, `|v| ≤ 2^53-1`이면 `Number`, 초과만 `BigInt`로 표현한다.
**정준성**: 같은 값이 두 표현으로 공존하지 않는다 — 모든 산술 extern은 작아진 결과를
`Number`로 정규화해 돌려준다(`nnorm`/`inorm`). 동등은 `==`(혼합 표현도 수학적 비교),
순서는 `<`/`<=`가 혼합 피연산자를 옳게 다룬다. fast path의 정확성 논거는
runtime.js의 Nat 섹션 주석 참조 (핵심: 참 결과가 안전 범위면 IEEE 연산은 정확하고,
넘으면 계산값도 2^53 이상으로 반올림돼 `r <= MAXN` 검사가 정확성 검사가 된다).
`USize`도 같은 하이브리드(랩어라운드는 BigInt 경로에서만 발생 가능), `UInt64`는
해시값이 상시 2^53을 넘어 순수 `BigInt`를 유지한다.

### 4.3 String

> 구현 개정 (2026-08-06): 표현이 **바이트-우선**으로 뒤집혔다 —
> `{s: string|null, buf: Uint8Array|null, off, len}`, 파일 태생은 `s = null`(지연 디코드),
> 부분 문자열은 `buf` 공유 + 오프셋 산술(무할당). emit-js/README.md 「플랜과 다른 점」 참조.

Lean `String`은 UTF-8 바이트 배열이고 `String.Pos`는 **바이트 오프셋**이다.
JS 문자열은 UTF-16이므로 표현을 그대로 쓰면 위치 API가 어긋난다.

- 표현: `{ s: string, bytes: Uint8Array | null }` — JS 문자열 + 지연 계산 UTF-8 캐시.
- `utf8ByteSize`, `get`, `next` 등 바이트 단위 extern은 `TextEncoder`로 채운 캐시 위에서 구현.
- extern 경계(콘솔 출력 등)에서는 `s`를 그대로 사용.
- 한국어 워들 솔버는 한글(멀티바이트)을 다루므로 **이 결정의 회귀 테스트를 한글 문자열로 작성한다.**

### 4.4 참조 카운팅: 에뮬레이션한다 (핵심 결정)

가장 중요한 트레이드오프. IR에는 `inc`/`dec`가 명시돼 있고, `reset`/`reuse`(메모리 재사용)와
`isShared`, 그리고 `Array.set`의 **RC=1 제자리 갱신**이 전부 RC 정보에 의존한다.

| 선택지 | 결과 |
|---|---|
| (a) RC 무시, GC에 전부 위임 | 단순하지만 `Array.set`이 항상 복사 → O(n). 솔버처럼 배열을 두드리는 코드는 사용 불가 수준 |
| (b) **RC를 카운터로 에뮬레이션** ✅ | 객체당 `rc` 필드 + 정수 증감. 해제는 여전히 GC 몫. 제자리 갱신 fast path 보존 |
| (c) 이스케이프 분석으로 선형성 재유도 | 이론상 최선, 비용 과대. 기각 |

채택: **(b)**. 방출 규칙:

```js
// inc x  →  if (typeof x === "object") x.rc++;         // c-플래그 없으면 typeof 검사 생략
// dec x  →  if (typeof x === "object") RT.lean_dec_ref(x);
//   ⚠ 단순 x.rc--로는 안 된다: rc가 0에 닿으면 C의 free처럼 자식 rc를 재귀 감소시켜야
//   한다. 빼먹으면 "자식 inc 후 컨테이너 dec" 패턴이 자식 rc를 영구히 부풀려 rc===1
//   fast path가 전부 죽는다 (qsort가 스왑마다 배열을 복사해 O(n²)이 되는 식).
//   같은 이유로 extern들도 C ABI 소유권 규약(fget inc 반환, 공유 복사 시 원소 inc,
//   uset 옛 원소 dec, apply의 클로저 소비 등)을 그대로 따른다.
// del x  →  (no-op)
// isShared x        →  x.rc > 1
// Array.set (extern) →  a.rc === 1 ? 제자리 갱신 : 복사 후 갱신
// reset n x →  x.rc === 1 ? x (토큰으로 전달) : (x.rc--, 0)
// reuse tok ctor ys →  typeof tok === "object" ? 필드 덮어쓰기 : 새 할당
```

`persistent` 플래그가 붙은 정적 객체는 `rc: Infinity`로 초기화해 항상 공유로 판정한다.

### 4.5 클로저와 적용

```js
// pap f ys        → { fn: l_f, arity: N, args: [...ys], rc: 1, t: -1 }  (t:-1 = 클로저 표식)
// ap x ys         → lean_apply(x, ys)
function lean_apply(c, args) {
  const total = c.args.length + args.length;
  if (total === c.arity)  return c.fn(...c.args, ...args);          // 정확히 충족
  if (total <   c.arity)  return { ...c, args: [...c.args, ...args], rc: 1 }; // 과소 적용
  const r = c.fn(...c.args, ...args.slice(0, c.arity - c.args.length));       // 과잉 적용
  return lean_apply(r, args.slice(c.arity - c.args.length));
}
```

C의 `lean_apply_1..16` 특수화는 phase 5의 최적화 항목 (JS는 가변 인자가 자연스러움).

### 4.6 조인 포인트와 제어 흐름

IR의 `jdecl`/`jmp`는 C에서 레이블+`goto`, LLVM에서 basic block이다. JS에는 goto가 없다.

- **조인 포인트**: `jmp`는 항상 꼬리 위치이므로, 함수 몸체를
  `while (true) { switch (__blk) { ... } }` 디스패치 루프로 방출한다
  (`jmp j ys` → 인자 대입 후 `__blk = j; continue`). 전방/후방 점프 모두 커버.
- **자기 꼬리 재귀** (`fap` 자기 호출이 꼬리 위치): 파라미터 재대입 + `continue`로
  같은 루프에 흡수. Lean 함수형 코드의 지배적 패턴이라 phase 1에 포함한다.
- **상호 꼬리 호출**: phase 1에서는 일반 호출(스택 소모)로 두고 한계로 문서화.
  phase 5에서 트램폴린 모드(`--trampoline`)로 **구현됨** — 꼬리 호출 그래프에서
  사이클(SCC)에 놓인 함수만 생 본체 `_tc_l_f` + 래퍼 `l_f`로 쪼개고, 사이클 안의 꼬리
  호출은 인자 슬롯 + id를 세팅하고 바운스 표식을 반환한다. 래퍼가 id로 `switch`해
  같은 SCC 멤버를 직접 호출하는 루프를 돌린다 (`emit-js/README.md`의 「트램폴린 모드」).
  사이클 밖의 꼬리 호출은 그대로 둔다 — SCC DAG를 내려가기만 하므로 스택이 상수 한정이다.

  ```js
  // 바운스 (사이클 안의 꼬리 호출) — 할당 없음
  __tc0 = x_5; __tcid = 6; return __TC;
  // 래퍼: 바깥에서 보이는 이름은 이쪽이다 (pap·export·비-꼬리 호출 전부)
  function l_isEven(x_1) {
    var __r = _tc_l_isEven(x_1);
    while (__r === __TC) switch (__tcid) {
      case 5: __r = _tc_l_isEven(__tc0); break;
      default: __r = _tc_l_isOdd(__tc0); break;
    }
    return __r;
  }
  ```

  주의할 지점은 **소유권**이다. IR의 꼬리 호출은 대개 `let x := fap c ys; dec ys…; ret x`
  꼴이라(빌린 파라미터), 바운스로 호출자 프레임을 없애려면 그 dec를 앞으로 끌어올려야
  한다. rc가 0에 닿는 경우만은 callee가 빌려 쓰는 동안 객체를 죽이는 셈이므로,
  rc를 1로 남기고 해제만 체인 끝으로 미룬다(`__tcd`). rc가 옳은 값보다 작아지지 않으므로
  제자리 갱신 판정이 틀리지 않는다 (반대로 커지면 복사가 늘 뿐 안전).

### 4.7 extern과 런타임 경계

`Decl.extern`(= C로 구현된 내장 함수)은 전부 `runtime.js`의 심볼로 연결한다.

- 방출 시점에 **필요한 extern 목록을 수집**해 매니페스트를 만든다.
- `runtime.js`에 없는 심볼은 로드 시점에 `throw new Error("missing extern: lean_nat_lxor")`
  — 조용한 오동작 대신 즉시 실패. 커버리지는 수요 주도로 넓힌다.
- IO: Lean IO는 동기 모델이므로 그대로 동기 구현한다.
  `IO.println` → Node는 `process.stdout.write`, 브라우저는 콜백 주입(데모 UI가 받아서 렌더).
  RealWorld 토큰은 `0`으로 방출.

### 4.8 모듈 구조와 초기화

- 모듈당 하나의 ESM 파일. 이름 맹글링은 EmitC의 규칙(`Lean.Name.mangle`, `l_` 접두)을
  재사용해 네이티브 심볼과 1:1 대응을 유지한다 (디버깅·diff에 유리).
- 닫힌 항(top-level 상수)은 EmitLLVM의 `emitInitFn`처럼 모듈별
  `init_Module()`에서 생성한다. import 의존성 순서로 호출하고 idempotent 가드를 둔다.
- 엔트리: `main`이 있으면 `runMain(args)`를 방출.

### 4.9 방출 예시 (목표 출력의 스케치)

```lean
def count (n : Nat) (acc : Nat) : Nat :=
  match n with
  | 0     => acc
  | m + 1 => count m (acc + 1)
```

```js
// 목표 출력 스케치 — 자기 꼬리 재귀가 루프로 흡수된 형태
export function l_count(n, acc) {
  while (true) {
    if (n === 0n) return acc;
    const m = n - 1n;
    acc = acc + 1n;
    n = m;
  }
}
```

## 5. 구현 로드맵

| Phase | 내용 | 완료 판정 |
|---|---|---|
| 0. 스파이크 | `trace.compiler.ir.result`로 IR 덤프 확인, hello world를 **손으로** JS 번역하며 runtime.js 표현(§4.1) 검증 | 손번역 JS가 Node에서 네이티브와 같은 출력 |
| 1. 스켈레톤 | 드라이버(.olean 로드 + Decl 수집) + 스칼라·`Nat` 전용 방출기, 조인 포인트 루프 | `count`류 함수의 자동 방출·실행 |
| 2. 런타임 코어 | 생성자 객체, `String`(한글 테스트 포함), `List`/`Option`, 클로저/`lean_apply` | 패턴 매칭·고차 함수 예제 통과 |
| 3. RC 에뮬레이션 | §4.4 규칙 + `Array` 제자리 갱신 fast path | `Array.set` 루프가 O(1)·복사 없음 확인 |
| 4. extern·IO | 매니페스트 주도 extern 구현, init 함수, `main` 실행 | **워들 솔버가 Node에서 end-to-end 동작** |
| 5. 최적화·데모 | 작은 Nat `Number` 이중 표현, apply 특수화, 브라우저 데모 페이지 | 솔버가 브라우저에서 체감 가능한 속도로 동작 |

## 6. 테스트 전략

1. **차등 테스트(핵심)**: 같은 Lean 프로그램을 네이티브와 EmitJS로 각각 빌드·실행해
   stdout을 비교한다. 코퍼스는 단계별로 축적 (산술 → 자료구조 → 문자열 → 솔버).
2. **한글 문자열 회귀**: `String.Pos` 바이트 의미론(§4.3)은 ASCII로는 안 깨진다.
   자모 분해·조합을 포함한 케이스를 phase 2부터 상시 실행.
3. **RC 의미론 테스트**: 공유된 배열 갱신 시 복사가 일어나는지(관찰 가능한 순수성),
   비공유 시 제자리 갱신인지(성능)를 각각 검증.
4. **골든 IR 테스트**: 방출기 입력을 IR 텍스트로 고정해 Lean 버전 변경 시 파손을 조기 감지.

## 7. 리스크

| 리스크 | 영향 | 완화 |
|---|---|---|
| 컴파일러 내부 API(IR, env 확장)는 안정 API가 아님 | Lean 버전 업마다 파손 가능 | toolchain 고정, 골든 IR 테스트, 접촉 면적을 Driver.lean에 격리 |
| BigInt 성능 | 산술 밀집 코드 느림 | phase 5 이중 표현; 벤치는 솔버 자체로 |
| extern 롱테일 | 라이브러리 쓸수록 미구현 심볼 증가 | 매니페스트 + 즉시 실패로 가시화, 수요 주도 구현 |
| RC 에뮬레이션 누락 시 조용한 성능 붕괴 | Array O(n) | §6-3 테스트로 상시 감시 |
| `Task`/스레드 사용 코드 | 미지원 | 로드 시점 명확한 에러, 문서화 |

## 8. 참고 자료

- [leanprover/lean4 PR #1837 — LLVM Backend (bollu)](https://github.com/leanprover/lean4/pull/1837) — 백엔드 추가의 전체 diff
- [`src/Lean/Compiler/IR/EmitLLVM.lean`](https://github.com/leanprover/lean4/blob/master/src/Lean/Compiler/IR/EmitLLVM.lean) — 상태 설계·방출 함수·런타임 링크의 참조 구현
- [`src/Lean/Compiler/IR/EmitC.lean`](https://github.com/leanprover/lean4/blob/master/src/Lean/Compiler/IR/EmitC.lean) — 가장 완전한 참조 백엔드, 맹글링·extern 처리의 출처
- [`src/Lean/Compiler/IR/Basic.lean`](https://github.com/leanprover/lean4/blob/master/src/Lean/Compiler/IR/Basic.lean) — `IRType`/`Expr`/`FnBody` 정의
- [SchrodingerZhu/lean-gccjit](https://github.com/SchrodingerZhu/lean-gccjit) — 포크 없는 Lake 패키지 백엔드 실험의 선례
- [T-Brick/lean2wasm](https://reservoir.lean-lang.org/@T-Brick/lean2wasm) — IR 소비 WASM 방출 실험 (WasmGC 검토 시 재방문)
- Counting Immutable Beans (Ullrich & de Moura) — `reset`/`reuse`·RC 의미론의 원전
