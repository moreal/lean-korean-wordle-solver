import Lean

/-!
# EmitJS.Externs — extern 해석 오버라이드 테이블

extern 해석 우선순위 (EMIT_JS_PLAN.md §4.7):
1. 이 테이블 (Lean 이름 → runtime.js 심볼) — inline C 패턴 등 표준 엔트리로 풀리지 않는 것
2. `@[extern "c_symbol"]` 표준 엔트리 → 같은 이름의 runtime.js 심볼
3. 실패 → 매니페스트 기록 + 호출 지점에 `RT.__missing(...)` 방출

커버리지는 수요 주도: 방출 시 매니페스트에 찍히는 것부터 채운다.
-/

namespace EmitJS.Externs
open Lean

/-- inline C 패턴이거나 이름이 불규칙한 extern들의 JS 심볼 매핑 -/
def jsOverride (n : Name) : Option String :=
  -- 필요해질 때마다 매니페스트를 보고 추가한다.
  match n with
  | _ => none

/-- fdecl 인트린식 오버라이드: IR 본문을 기계 번역하는 대신 runtime.js의 네이티브 JS
구현으로 통째로 대체할 stdlib 함수들. 방출기는 본문 대신 위임 래퍼를 방출하고,
드라이버는 본문의 참조를 도달성 폐포에서 제외한다.

extern과 동일한 규약이 적용된다: RC 소유권(인자는 owned), 관찰 동작(결과·에러)이
원본 Lean 정의와 정확히 일치해야 한다 (difftest가 감시). 커버리지는 프로파일 주도 —
기계 번역된 코드가 병목으로 측정된 것만 추가한다. -/
def fdeclOverride (n : Name) : Option String :=
  match n with
  -- 줄 단위 getLine 루프(Buffer 이어붙이기 + 줄마다 디코드)를 통읽기 + 분할로 대체.
  -- v4.31 Init.System.IO의 의미론: \n으로 끝나면 \n(직전 \r 포함) 제거 후 push,
  -- \n 없이 끝나는 마지막 줄은 그대로 push, 빈 getLine(EOF)이면 종료.
  | `IO.FS.Handle.lines => some "lean_emitjs_handle_lines"
  -- `bs.foldl push as` (원소마다 fold 반복 + push 호출, 공유 시 slice 후 n회 push)를
  -- 벌크 연산 하나로. `_redArg`만 덮는다 — 이 이름의 IR에서 `bs`가 borrowed임을
  -- 방출된 코드로 직접 확인했고(원소 inc, bs는 dec 없음), 런타임 구현이 그 규약을 따른다.
  -- 타입 인자를 지운 일반형 `Array.append`은 도달 시 IR 본문 그대로 방출된다(느리지만 안전).
  | `Array.append._redArg => some "lean_array_append"
  -- 앞뒤 공백을 skipWhile/revSkipWhile로 훑으며 중간 Slice와 Nat 위치를 만드는 대신
  -- 바이트를 직접 훑는다 (사전 로드에서 줄마다 Slice 3개가 나오던 자리).
  | `String.Slice.trimAscii => some "lean_emitjs_slice_trim_ascii"
  | _ => none

/-- 소형 extern의 방출 시점 인라인 — C 백엔드에서 `lean.h`의 `static inline`이 공짜로
받는 인라이닝의 JS 대응물. `fap` 호출 지점에서 `RT.*` 호출 대신 연산자 식을 방출한다.

두 가지 불변식:
- 의미는 runtime.js의 동명 함수와 **정확히** 일치해야 한다 (difftest가 감시).
- 심볼은 runtime.js에 실제로 존재해야 한다 — `pap`(클로저) 경로는 여전히 `RT.{sym}`을
  참조하고, 해석 결과가 `__check` 목록에 들어가기 때문이다.

혼합 수 표현(Number/BigInt 하이브리드) 주의: Nat/Int/USize 비교는 `==`/`<`/`<=`가
수학적 비교라 그대로 쓰고, 단일 표현 타입(uint*/float)은 runtime과 같은 `===`를 쓴다.

**fast path + fallback 꼴**: 흔한 경우만 인라인하고 나머지는 같은 `RT.{sym}` 호출로
넘기는 항목들이 있다 (산술의 BigInt 경계, 배열의 공유 상태). 이 꼴은 가드만 맞으면
의미 일치가 자명하므로 — 넘어간 경우는 원래 함수가 그대로 처리한다 — 새 항목도
이 형태를 우선한다. -/
def inlineJs? (sym : String) (z : String) (args : Array String) : Option (Array String) :=
  if args.isEmpty then none else
  let a := args[0]!
  let b := fun () => args[1]!
  let c := fun () => args[2]!
  let one := fun (e : String) => some #[s!"var {z} = {e};"]
  -- 양쪽이 Number일 때만 `e`, 아니면 런타임 함수로 위임
  let bothNum := fun (e : String) =>
    one s!"typeof {a} === \"number\" && typeof {b ()} === \"number\" ? {e} : RT.{sym}({a}, {b ()})"
  match sym, args.size with
  -- 산술 fast path: 두 피연산자가 Number이고 참 결과가 안전 범위인 흔한 경우.
  -- 안전 범위 판정 근거는 runtime.js의 동명 함수 주석과 같다.
  | "lean_nat_add", 2 | "lean_usize_add", 2 =>
    bothNum s!"{a} + {b ()} <= 9007199254740991 ? {a} + {b ()} : RT.{sym}({a}, {b ()})"
  | "lean_nat_sub", 2 => bothNum s!"{a} > {b ()} ? {a} - {b ()} : 0"
  | "lean_usize_sub", 2 =>
    bothNum s!"{a} >= {b ()} ? {a} - {b ()} : RT.lean_usize_sub({a}, {b ()})"
  | "lean_usize_of_nat", 1 => one s!"typeof {a} === \"number\" ? {a} : RT.lean_usize_of_nat({a})"
  -- Array 제자리 갱신 fast path: rc === 1이면 사본 없이 직접 고친다.
  -- 공유 상태(사본 필요)는 런타임이 맡는다.
  | "lean_array_push", 2 =>
    some #[s!"var {z};",
           s!"if ({a}.rc === 1) \{ {a}.f.push({b ()}); {z} = {a}; } " ++
             s!"else {z} = RT.lean_array_push({a}, {b ()});"]
  | "lean_array_fswap", 3 =>
    some #[s!"var {z};",
           s!"if ({a}.rc === 1) \{ var {z}__t = {a}.f[{b ()}]; " ++
             s!"{a}.f[{b ()}] = {a}.f[{c ()}]; {a}.f[{c ()}] = {z}__t; {z} = {a}; } " ++
             s!"else {z} = RT.lean_array_fswap({a}, {b ()}, {c ()});"]
  | "lean_array_uset", 3 =>
    some #[s!"var {z};",
           s!"if ({a}.rc === 1) \{ var {z}__o = {a}.f[{b ()}]; " ++
             s!"if (typeof {z}__o === \"object\" && --{z}__o.rc === 0) RT.lean_free({z}__o); " ++
             s!"{a}.f[{b ()}] = {c ()}; {z} = {a}; } " ++
             s!"else {z} = RT.lean_array_uset({a}, {b ()}, {c ()});"]
  -- 비교 (하이브리드: 혼합 표현도 옳은 수학적 비교)
  | "lean_nat_dec_eq", 2 | "lean_int_dec_eq", 2 | "lean_usize_dec_eq", 2 =>
    one s!"{a} == {b ()} ? 1 : 0"
  | "lean_nat_dec_lt", 2 | "lean_int_dec_lt", 2 | "lean_usize_dec_lt", 2 =>
    one s!"{a} < {b ()} ? 1 : 0"
  | "lean_nat_dec_le", 2 | "lean_int_dec_le", 2 | "lean_usize_dec_le", 2 =>
    one s!"{a} <= {b ()} ? 1 : 0"
  | "lean_int_dec_nonneg", 1 => one s!"{a} >= 0 ? 1 : 0"
  -- 비교 (단일 표현: uint8/16/32는 Number, uint64는 BigInt, float는 Number)
  | "lean_uint8_dec_eq", 2 | "lean_uint16_dec_eq", 2 | "lean_uint32_dec_eq", 2
  | "lean_uint64_dec_eq", 2 | "lean_float_dec_eq", 2 =>
    one s!"{a} === {b ()} ? 1 : 0"
  | "lean_uint8_dec_lt", 2 | "lean_uint16_dec_lt", 2 | "lean_uint32_dec_lt", 2
  | "lean_uint64_dec_lt", 2 | "lean_float_dec_lt", 2 =>
    one s!"{a} < {b ()} ? 1 : 0"
  | "lean_uint8_dec_le", 2 | "lean_uint16_dec_le", 2 | "lean_uint32_dec_le", 2
  | "lean_uint64_dec_le", 2 | "lean_float_dec_le", 2 =>
    one s!"{a} <= {b ()} ? 1 : 0"
  -- 문자열은 바이트-우선(지연 디코드)이라 s가 null일 수 있다 — 둘 다 디코드돼 있을 때만 인라인
  | "lean_string_dec_eq", 2 =>
    one (s!"{a}.s !== null && {b ()}.s !== null ? ({a}.s === {b ()}.s ? 1 : 0) " ++
         s!": RT.lean_string_dec_eq({a}, {b ()})")
  -- Array (uget은 소유 반환 → rc 증가; 인덱스는 하이브리드여도 JS 키 변환이 옳다)
  | "lean_array_get_size", 1 | "lean_array_size", 1 => one s!"{a}.f.length"
  | "lean_array_uget", 2 | "lean_array_fget", 2 =>
    some #[s!"var {z} = {a}.f[{b ()}];",
           s!"if (typeof {z} === \"object\") {z}.rc++;"]
  | "lean_array_uget_borrowed", 2 | "lean_array_fget_borrowed", 2 =>
    one s!"{a}.f[{b ()}]"
  -- 항등 변환
  | "lean_uint8_to_nat", 1 | "lean_uint16_to_nat", 1 | "lean_uint32_to_nat", 1
  | "lean_usize_to_nat", 1 | "lean_char_to_nat", 1 | "lean_nat_to_int", 1
  | "lean_uint8_to_uint16", 1 | "lean_uint8_to_uint32", 1 | "lean_uint16_to_uint32", 1
  | "lean_uint32_to_usize", 1 =>
    one a
  | "lean_int_to_nat", 1 => one s!"{a} < 0 ? 0 : {a}"
  | "lean_int_neg", 1 => one s!"{a} === 0 ? 0 : -{a}"
  | "lean_nat_abs", 1 => one s!"{a} < 0 ? -{a} : {a}"
  -- 폭 변환
  | "lean_uint8_to_uint64", 1 | "lean_uint16_to_uint64", 1 | "lean_uint32_to_uint64", 1
  | "lean_bool_to_uint64", 1 =>
    one s!"BigInt({a})"
  | "lean_uint64_to_uint32", 1 => one s!"Number({a} & 0xffffffffn)"
  | "lean_uint32_to_uint16", 1 => one s!"{a} & 0xffff"
  | "lean_uint16_to_uint8", 1 => one s!"{a} & 0xff"
  -- uint64 (BigInt)
  | "lean_uint64_add", 2 => one s!"BigInt.asUintN(64, {a} + {b ()})"
  | "lean_uint64_sub", 2 => one s!"BigInt.asUintN(64, {a} - {b ()})"
  | "lean_uint64_mul", 2 => one s!"BigInt.asUintN(64, {a} * {b ()})"
  | "lean_uint64_div", 2 => one s!"{b ()} === 0n ? 0n : {a} / {b ()}"
  | "lean_uint64_mod", 2 => one s!"{b ()} === 0n ? {a} : {a} % {b ()}"
  | "lean_uint64_land", 2 => one s!"{a} & {b ()}"
  | "lean_uint64_lor", 2 => one s!"{a} | {b ()}"
  | "lean_uint64_lxor", 2 | "lean_uint64_xor", 2 => one s!"{a} ^ {b ()}"
  | "lean_uint64_shift_left", 2 => one s!"BigInt.asUintN(64, {a} << ({b ()} & 63n))"
  | "lean_uint64_shift_right", 2 => one s!"{a} >> ({b ()} & 63n)"
  | "lean_uint64_mix_hash", 2 => one s!"BigInt.asUintN(64, {a} * 33n + {b ()})"
  -- uint32 (Number, 랩어라운드는 >>> 0)
  | "lean_uint32_add", 2 => one s!"({a} + {b ()}) >>> 0"
  | "lean_uint32_sub", 2 => one s!"({a} - {b ()}) >>> 0"
  | "lean_uint32_mul", 2 => one s!"Math.imul({a}, {b ()}) >>> 0"
  | "lean_uint32_div", 2 => one s!"{b ()} === 0 ? 0 : ({a} / {b ()}) >>> 0"
  | "lean_uint32_mod", 2 => one s!"{b ()} === 0 ? {a} : {a} % {b ()}"
  | "lean_uint32_land", 2 => one s!"({a} & {b ()}) >>> 0"
  | "lean_uint32_lor", 2 => one s!"({a} | {b ()}) >>> 0"
  | "lean_uint32_lxor", 2 => one s!"({a} ^ {b ()}) >>> 0"
  | "lean_uint32_shift_left", 2 => one s!"({a} << ({b ()} & 31)) >>> 0"
  | "lean_uint32_shift_right", 2 => one s!"{a} >>> ({b ()} & 31)"
  -- uint8 / uint16
  | "lean_uint8_add", 2 => one s!"({a} + {b ()}) & 0xff"
  | "lean_uint8_sub", 2 => one s!"({a} - {b ()}) & 0xff"
  | "lean_uint8_mul", 2 => one s!"({a} * {b ()}) & 0xff"
  | "lean_uint8_div", 2 => one s!"{b ()} === 0 ? 0 : Math.floor({a} / {b ()})"
  | "lean_uint8_mod", 2 => one s!"{b ()} === 0 ? {a} : {a} % {b ()}"
  | "lean_uint8_land", 2 => one s!"{a} & {b ()}"
  | "lean_uint8_lor", 2 => one s!"{a} | {b ()}"
  | "lean_uint8_lxor", 2 => one s!"{a} ^ {b ()}"
  | "lean_uint8_shift_left", 2 => one s!"({a} << ({b ()} & 7)) & 0xff"
  | "lean_uint8_shift_right", 2 => one s!"{a} >> ({b ()} & 7)"
  | "lean_uint16_add", 2 => one s!"({a} + {b ()}) & 0xffff"
  | "lean_uint16_sub", 2 => one s!"({a} - {b ()}) & 0xffff"
  | "lean_uint16_land", 2 => one s!"{a} & {b ()}"
  | "lean_uint16_lor", 2 => one s!"{a} | {b ()}"
  | "lean_uint16_lxor", 2 => one s!"{a} ^ {b ()}"
  | "lean_uint16_shift_left", 2 => one s!"({a} << ({b ()} & 15)) & 0xffff"
  | "lean_uint16_shift_right", 2 => one s!"{a} >> ({b ()} & 15)"
  -- Float
  | "lean_float_add", 2 => one s!"{a} + {b ()}"
  | "lean_float_sub", 2 => one s!"{a} - {b ()}"
  | "lean_float_mul", 2 => one s!"{a} * {b ()}"
  | "lean_float_div", 2 => one s!"{a} / {b ()}"
  | "lean_float_negate", 1 => one s!"-{a}"
  | "lean_float_of_nat", 1 | "lean_float_of_int", 1 => one s!"Number({a})"
  -- String 위치 순회 (바이트-우선 표현의 fast path: 인코딩된 상태 + Number 위치 + 범위 안.
  -- 경계·미인코딩·BigInt 위치는 전부 RT 폴백이 원래 의미로 처리한다)
  | "lean_string_utf8_next", 2 | "lean_string_utf8_next_fast", 2 =>
    some #[s!"var {z};",
           s!"if (typeof {b ()} === \"number\" && {a}.buf !== null && {b ()} < {a}.len) \{ " ++
             s!"var {z}__c = {a}.buf[{a}.off + {b ()}]; " ++
             s!"{z} = {b ()} + ({z}__c < 128 ? 1 : {z}__c < 224 ? 2 : {z}__c < 240 ? 3 : 4); } " ++
             s!"else {z} = RT.{sym}({a}, {b ()});"]
  | "lean_string_utf8_get", 2 | "lean_string_utf8_get_fast", 2 | "lean_string_utf8_get_bang", 2 =>
    some #[s!"var {z};",
           s!"if (typeof {b ()} === \"number\" && {a}.buf !== null && {b ()} < {a}.len) \{ " ++
             s!"var {z}__u = {a}.buf, {z}__i = {a}.off + {b ()}, {z}__c = {z}__u[{z}__i]; " ++
             s!"{z} = {z}__c < 128 ? {z}__c " ++
             s!": {z}__c < 224 ? (({z}__c & 31) << 6) | ({z}__u[{z}__i + 1] & 63) " ++
             s!": {z}__c < 240 ? (({z}__c & 15) << 12) | (({z}__u[{z}__i + 1] & 63) << 6) | ({z}__u[{z}__i + 2] & 63) " ++
             s!": (({z}__c & 7) << 18) | (({z}__u[{z}__i + 1] & 63) << 12) | (({z}__u[{z}__i + 2] & 63) << 6) | ({z}__u[{z}__i + 3] & 63); } " ++
             s!"else {z} = RT.{sym}({a}, {b ()});"]
  -- Char
  | "lean_char_utf8_size", 1 =>
    one s!"{a} < 128 ? 1 : {a} < 2048 ? 2 : {a} < 65536 ? 3 : 4"
  | _, _ => none

end EmitJS.Externs
