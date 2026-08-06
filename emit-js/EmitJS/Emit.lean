import Lean
import EmitJS.Externs

/-!
# EmitJS.Emit — IR `Decl` → JavaScript 방출기

EMIT_JS_PLAN.md §4의 결정 사항 구현:
- 값 표현: 스칼라 ctor = `Number`, Nat/Int/USize = 2^53 이하 `Number`·초과 `BigInt`(하이브리드),
  UInt64 = `BigInt`, 힙 ctor = `{t, rc, f}` (§4.1·§4.2)
- RC 에뮬레이션: `inc` → `rc` 증가, `dec` → `lean_dec_ref`(0 도달 시 자식 재귀 해제), 메모리 해제는 GC 몫 (§4.4)
- 조인 포인트: `while (true) switch (__b)` 디스패치 루프, `jmp` → 대입 + `continue` (§4.6)
- 자기 꼬리 재귀: 파라미터 재대입 + `continue` (§4.6)
- 상호 꼬리 재귀: 트램폴린 모드(`--trampoline`) — 꼬리 호출 사이클에 놓인 함수만
  `_tc_l_f`(바운스 반환) + `l_f`(바운스를 소진하는 래퍼)로 쪼개 방출 (§4.6)
- extern: runtime.js 심볼로 연결, 미해결은 매니페스트에 수집 (§4.7)
-/

namespace EmitJS
open Lean Lean.IR

/-- Lean 이름 → JS 식별자. EmitC와 같은 맹글링(`l_` 접두)을 재사용해 네이티브 심볼과 1:1 대응. -/
def jsName (n : Name) : String := n.mangle

/-- 0-파라미터 decl(닫힌 항)의 값을 만드는 초기화 함수 이름.
맹글링이 `_`를 이스케이프하므로 `_init_` 접두는 어떤 `l_...`와도 충돌하지 않는다. -/
def initFnName (n : Name) : String := "_init_" ++ jsName n

/-- 트램폴린 모드에서 함수의 "생" 본체(바운스 표식을 반환할 수 있는 쪽) 이름.
같은 이유(`_`가 맹글링에서 이스케이프됨)로 `l_...`·`_init_...`와 충돌하지 않는다. -/
def tcFnName (n : Name) : String := "_tc_" ++ jsName n

/-- 바운스 표식과 슬롯의 JS 이름 (방출 모듈 최상위에 선언된다). -/
def trampMark : String := "__TC"
/-- 다음에 뛸 대상의 id. 래퍼의 `switch`가 이걸 보고 **직접 호출**로 분기한다
(함수 참조를 넣고 간접 호출하면 호출 지점이 megamorphic이라 2배 가까이 느리다). -/
def trampIdSlot : String := "__tcid"
def trampArgSlot (i : Nat) : String := s!"__tc{i}"
/-- id → 생 본체 테이블. 멤버가 아주 많은 SCC의 래퍼만 이 간접 호출로 폴백한다. -/
def trampFnTable : String := "__tcfns"
/-- 체인이 끝난 뒤로 미뤄 둔 dec 대상들 (아래 `tailRCOps` 주석 참조) -/
def trampPending : String := "__tcd"

/-- 래퍼에 `switch` 케이스를 펼치는 SCC 크기 상한. 넘으면 `__tcfns[id](…)` 간접 호출로
폴백한다 (케이스 수는 SCC 크기의 제곱으로 늘어난다 — 멤버마다 래퍼가 하나씩이므로). -/
def trampSwitchLimit : Nat := 8

/-- 트램폴린 대상들의 배치 정보 (Driver가 채운다). -/
structure TrampInfo where
  /-- 대상 함수 → 바운스 id -/
  ids : Std.HashMap Name Nat := {}
  /-- 대상 함수 → SCC 번호. 바운스는 **같은 SCC 안에서만** 한다 —
  SCC를 넘는 꼬리 호출은 DAG를 따라 내려가기만 하므로 스택이 상수로 한정된다. -/
  scc : Std.HashMap Name Nat := {}
  /-- SCC 번호 → 멤버 (id 순) -/
  members : Std.HashMap Nat (Array Name) := {}
  /-- 인자 슬롯 개수 = 대상들의 최대 arity -/
  slots : Nat := 0
  /-- `trampSwitchLimit`을 넘는 SCC가 있어 `__tcfns` 테이블이 필요한가 -/
  needTable : Bool := false

def vname (x : VarId) : String := s!"x_{x.idx}"

def argToJs : Arg → String
  | .var x => vname x
  | .erased => "0"

private def hexDigit (n : Nat) : Char :=
  if n < 10 then Char.ofNat ('0'.toNat + n) else Char.ofNat ('a'.toNat + n - 10)

private def uEscape (n : Nat) : String :=
  let h := fun i => hexDigit ((n >>> (4*i)) % 16)
  s!"\\u{h 3}{h 2}{h 1}{h 0}"

/-- JS 문자열 리터럴. 한글 등 비ASCII는 원문 유지(UTF-8 출력), 제어문자·따옴표만 이스케이프. -/
def jsStrLit (s : String) : String := Id.run do
  let mut r := "\""
  for c in s.toList do
    if c == '"' then r := r ++ "\\\""
    else if c == '\\' then r := r ++ "\\\\"
    else if c == '\n' then r := r ++ "\\n"
    else if c == '\r' then r := r ++ "\\r"
    else if c == '\t' then r := r ++ "\\t"
    else if c.toNat < 32 || c.toNat == 0x2028 || c.toNat == 0x2029 then r := r ++ uEscape c.toNat
    else r := r.push c
  return r ++ "\""

/-- `Number`로 표현하는 스칼라 타입 (uint64/usize는 2^53 초과 가능 → BigInt). -/
def isNumberScalar : IRType → Bool
  | .uint8 | .uint16 | .uint32 | .float | .float32 => true
  | _ => false

structure Ctx where
  declMap : Std.HashMap Name Decl
  currName : Name := .anonymous
  currParams : Array Param := #[]
  jpParams : Std.HashMap Nat (Array Param) := {}
  /-- 조인 포인트가 있어 디스패치 루프(`__b`/`switch`)로 방출 중인가 -/
  dispatch : Bool := false
  /-- 트램폴린 대상 배치 (`--trampoline`일 때만 비어 있지 않다) -/
  tramp : TrampInfo := {}
  /-- 지금 방출 중인 함수가 트램폴린 대상인가 (= 바운스를 반환해도 되는가) -/
  inTramp : Bool := false
  /-- `case`의 `.ctor` alt 본문 안에서: 스크루티니 변수 idx → 그 ctor의 객체 필드 수.
  inc/dec 융합(§4.4)이 "모든 필드가 inc됐는가"를 판정하는 데 쓴다. -/
  ctorFields : Std.HashMap Nat Nat := {}
  /-- `proj`로 만들어진 변수 idx → (부모 변수 idx, 필드 인덱스) -/
  projOf : Std.HashMap Nat (Nat × Nat) := {}
  indent : Nat := 0

structure St where
  out : Array String := #[]
  /-- 사용한 extern: Lean 이름 → runtime.js 심볼 (로드 시점 검증 목록) -/
  used : Std.HashMap Name String := {}
  /-- 해결하지 못한 extern: Lean 이름 → 사유 (매니페스트) -/
  missing : Std.HashMap Name String := {}

abbrev M := ReaderT Ctx (EStateM String St)

def emit (s : String) : M Unit := modify fun st => { st with out := st.out.push s }

def emitLn (s : String) : M Unit := do
  emit (("".pushn ' ' (2 * (← read).indent)) ++ s ++ "\n")

def withIndent (x : M α) : M α := withReader (fun c => { c with indent := c.indent + 1 }) x

def getDecl? (n : Name) : M (Option Decl) := return (← read).declMap[n]?

/-- 함수 본체 전체에서 조인 포인트를 (중첩 포함) 평탄하게 수집한다.
JS에는 goto가 없으므로 전부 최상위 디스패치 switch의 case로 방출된다 (§4.6). -/
partial def collectJPs (b : FnBody) : Array (Nat × Array Param × FnBody) :=
  match b with
  | .jdecl j xs v k => collectJPs v ++ #[(j.idx, xs, v)] ++ collectJPs k
  | .case _ _ _ alts => alts.foldl (fun acc a => acc ++ collectJPs a.body) #[]
  | .ret _ | .jmp _ _ | .unreachable => #[]
  | other => collectJPs other.body

/-- 꼬리 호출 뒤에 붙는 RC 명령 (§4.6). 빌린(borrowed) 파라미터를 받는 함수를 부르면
IR은 `let x := fap c ys; dec ys…; ret x` 꼴이 되므로, 꼬리 호출 판정이 `ret` 직전의
inc/dec를 지나칠 수 있어야 한다. -/
inductive TailRC where
  | inc (x : VarId) (n : Nat) (checked persistent : Bool)
  | dec (x : VarId) (n : Nat) (checked persistent : Bool)

/-- `let x := …; <RC 명령들>; ret x` 모양이면 그 RC 명령들을 돌려준다.
RC 명령이 결과 `x` 자신을 건드리면 꼬리 호출로 보지 않는다. `del`은 방출에서 no-op이라 버린다. -/
partial def tailRCOps (x : VarId) : FnBody → Array TailRC → Option (Array TailRC)
  | .ret (.var r), acc => if r == x then some acc else none
  | .inc y n c p k, acc => if y == x then none else tailRCOps x k (acc.push (.inc y n c p))
  | .dec y n c p k, acc => if y == x then none else tailRCOps x k (acc.push (.dec y n c p))
  | .del y k, acc => if y == x then none else tailRCOps x k acc
  | _, _ => none

/-- 꼬리 호출이면 `(대상, 인자, 뒤따르는 RC 명령)` -/
def tailCall? : FnBody → Option (Name × Array Arg × Array TailRC)
  | .vdecl x _ (.fap c ys) k => (tailRCOps x k #[]).map fun ops => (c, ys, ops)
  | _ => none

/-- `let x := fap self ys; ret x` 형태의 자기 꼬리 호출이 존재하는가 -/
partial def hasSelfTail (f : Name) (b : FnBody) : Bool :=
  match b with
  | .vdecl x _ (.fap c _) (.ret (.var r)) => c == f && x == r
  | .jdecl _ _ v k => hasSelfTail f v || hasSelfTail f k
  | .case _ _ _ alts => alts.any (hasSelfTail f ·.body)
  | .ret _ | .jmp _ _ | .unreachable => false
  | other => hasSelfTail f other.body

/-- extern을 runtime.js 심볼로 해석한다. 실패하면 매니페스트에 기록하고 `none`. -/
def resolveExtern (c : Name) (ext : ExternAttrData) : M (Option String) := do
  match Externs.jsOverride c with
  | some sym =>
    modify fun st => { st with used := st.used.insert c sym }
    return some sym
  | none =>
  match getExternEntryFor ext `c with
  | some (.standard _ fn) =>
    modify fun st => { st with used := st.used.insert c fn }
    return some fn
  | some (.inline _ pat) =>
    modify fun st => { st with missing := st.missing.insert c s!"inline C pattern: {pat}" }
    return none
  | some (.adhoc _) =>
    modify fun st => { st with missing := st.missing.insert c "adhoc extern (mangled C symbol)" }
    return none
  | some .opaque | none =>
    modify fun st => { st with missing := st.missing.insert c "opaque/no entry (IR not exported)" }
    return none

/-- extern 호출 인자: C ABI와 동일하게 erased/void 파라미터는 제거 (EmitC와 같은 규칙) -/
def externArgs (xs : Array Param) (ys : Array Arg) : Array String :=
  (xs.zip ys).filterMap fun (p, y) =>
    if p.ty.isVoid || p.ty.isErased then none else some (argToJs y)

def joinArgs (ys : Array Arg) : String := ", ".intercalate (ys.toList.map argToJs)

/-- 병렬 대입 (jmp 인자 → JP 파라미터, 자기 꼬리 호출 인자 → 함수 파라미터).
인자가 대상 파라미터 집합과 겹치면 임시 변수를 거쳐 순서 의존성을 제거한다. -/
def emitAssignments (ps : Array Param) (ys : Array Arg) : M Unit := do
  let isIdentity := fun (p : Param) (y : Arg) =>
    match y with | .var v => v.idx == p.x.idx | .erased => false
  let overlap := ys.any fun y =>
    match y with | .var v => ps.any (·.x.idx == v.idx) | .erased => false
  if overlap then
    for i in [0:ps.size] do
      if !isIdentity ps[i]! ys[i]! then
        emitLn s!"var __t{i} = {argToJs ys[i]!};"
    for i in [0:ps.size] do
      if !isIdentity ps[i]! ys[i]! then
        emitLn s!"{vname ps[i]!.x} = __t{i};"
  else
    for i in [0:ps.size] do
      if !isIdentity ps[i]! ys[i]! then
        emitLn s!"{vname ps[i]!.x} = {argToJs ys[i]!};"

def emitFap (z : VarId) (c : Name) (ys : Array Arg) : M Unit := do
  match ← getDecl? c with
  | some (.fdecl _ xs _ _ _) =>
    if xs.isEmpty then
      emitLn s!"var {vname z} = {jsName c};"
    else
      emitLn s!"var {vname z} = {jsName c}({joinArgs ys});"
  | some (.extern _ xs _ ext) =>
    match ← resolveExtern c ext with
    | some sym =>
      let args := externArgs xs ys
      -- 소형 extern은 호출 대신 연산자 식으로 인라인 (Externs.inlineJs? 참조)
      match Externs.inlineJs? sym (vname z) args with
      | some lines => for l in lines do emitLn l
      | none =>
        if xs.isEmpty then
          emitLn s!"var {vname z} = RT.{sym};"
        else
          emitLn s!"var {vname z} = RT.{sym}({", ".intercalate args.toList});"
    | none => emitLn s!"var {vname z} = RT.__missing({jsStrLit c.toString});"
  | none => throw s!"emitFap: unknown declaration '{c}' (reachability bug)"

def emitPap (z : VarId) (c : Name) (ys : Array Arg) : M Unit := do
  match ← getDecl? c with
  | some (.fdecl _ xs _ _ _) =>
    emitLn s!"var {vname z} = \{ fn: {jsName c}, arity: {xs.size}, args: [{joinArgs ys}], rc: 1, t: -1 };"
  | some (.extern _ xs _ ext) =>
    match ← resolveExtern c ext with
    | some sym =>
      let fnRef ← if xs.any fun p => p.ty.isVoid || p.ty.isErased then
        -- erased 파라미터가 있는 extern은 클로저 호출 시 이를 걸러내는 래퍼가 필요
        let params := ", ".intercalate ((List.range xs.size).map fun i => s!"a{i}")
        let kept := ", ".intercalate ((xs.toList.zipIdx.filter fun (p, _) =>
          !(p.ty.isVoid || p.ty.isErased)).map fun (_, i) => s!"a{i}")
        pure s!"(({params}) => RT.{sym}({kept}))"
      else
        pure s!"RT.{sym}"
      emitLn s!"var {vname z} = \{ fn: {fnRef}, arity: {xs.size}, args: [{joinArgs ys}], rc: 1, t: -1 };"
    | none => emitLn s!"var {vname z} = RT.__missing({jsStrLit c.toString});"
  | none => throw s!"emitPap: unknown declaration '{c}' (reachability bug)"

def emitVDecl (z : VarId) (t : IRType) (e : IR.Expr) : M Unit := do
  match e with
  | .ctor i ys =>
    if i.size == 0 && i.usize == 0 && i.ssize == 0 then
      emitLn s!"var {vname z} = {i.cidx};"
    else
      -- 고정 슬롯 ctor ({t, rc, n, f0…}): 객체+배열 2할당 대신 1할당.
      -- n = 객체 필드 수 (dec_ref/mark_persistent의 순회 범위 — 스칼라 슬롯은 제외).
      -- 스칼라 슬롯(usize/ssize)도 지금 0으로 채운다 — 이후 uset/sset이 프로퍼티를
      -- 추가하며 히든 클래스를 바꾸지 않도록.
      let objFields := ys.toList.zipIdx.map fun (y, k) => s!"f{k}: {argToJs y}"
      let scalarSlots := (List.range (i.usize + i.ssize)).map fun k => s!"f{i.size + k}: 0"
      let fields := ", ".intercalate (objFields ++ scalarSlots)
      emitLn s!"var {vname z} = \{ t: {i.cidx}, rc: 1, n: {i.size}, {fields} };"
  | .reset _ _ | .reuse .. =>
    throw s!"reset/reuse in stored IR of '{(← read).currName}' — ExpandResetReuse should have run"
  | .proj i x => emitLn s!"var {vname z} = {vname x}.f{i};"
  | .uproj i x => emitLn s!"var {vname z} = {vname x}.f{i};"
  | .sproj n o x => emitLn s!"var {vname z} = {vname x}.f{n + o};"
  | .fap c ys => emitFap z c ys
  | .pap c ys => emitPap z c ys
  | .ap x ys => emitLn s!"var {vname z} = RT.lean_apply({vname x}, [{joinArgs ys}]);"
  | .box _ x => emitLn s!"var {vname z} = {vname x};"
  | .unbox x => emitLn s!"var {vname z} = {vname x};"
  | .lit (.num n) =>
    if isNumberScalar t then emitLn s!"var {vname z} = {n};"
    else if t matches .uint64 then emitLn s!"var {vname z} = {n}n;"
    -- Nat/Int/USize 하이브리드 표현: 2^53-1 이하는 Number가 정준, 초과만 BigInt (§4.2)
    else if n ≤ 9007199254740991 then emitLn s!"var {vname z} = {n};"
    else emitLn s!"var {vname z} = {n}n;"
  | .lit (.str s) => emitLn s!"var {vname z} = RT.lean_mk_string({jsStrLit s});"
  | .isShared x => emitLn s!"var {vname z} = {vname x}.rc > 1 ? 1 : 0;"

/-- `inc`/`dec` 방출 (§4.4). inc는 rc 증가만이지만, dec는 rc가 0에 닿으면 C의 free처럼
자식 rc를 재귀적으로 감소시켜야 하므로 런타임 `lean_dec_ref`를 호출한다 — 이걸 빼먹으면
자식 rc가 부풀어 rc === 1 제자리 갱신 fast path가 죽는다 (qsort가 O(n²)이 되는 식).
`checked`면 스칼라 가능성이 있어 typeof 검사가 필요. -/
def emitRC (x : VarId) (op : String) (n : Nat) (checked : Bool) : M Unit := do
  -- dec는 카운터 감소를 호출 지점에 인라인한다: 방출 지점은 대개 한 가지 ctor 형태만
  -- 보므로 rc 접근이 단형이고, 살아남는 흔한 경우에 함수 호출이 없다. 0에 닿은
  -- 객체의 자식 해제만 RT.lean_free가 맡는다.
  if op == "+" then
    let upd := if n == 1 then s!"{vname x}.rc++" else s!"{vname x}.rc += {n}"
    if checked then
      emitLn s!"if (typeof {vname x} === \"object\") {upd};"
    else
      emitLn s!"{upd};"
  else
    if n == 1 then
      if checked then
        emitLn s!"if (typeof {vname x} === \"object\" && --{vname x}.rc === 0) RT.lean_free({vname x});"
      else
        emitLn s!"if (--{vname x}.rc === 0) RT.lean_free({vname x});"
    else
      let call := s!"RT.lean_dec_ref_n({vname x}, {n})"
      if checked then
        emitLn s!"if (typeof {vname x} === \"object\") {call};"
      else
        emitLn s!"{call};"

/-- 꼬리 호출 앞으로 끌어올린 dec (§4.6 트램폴린).

호출자 프레임은 바운스와 함께 사라지므로 "호출 뒤에 dec"를 "호출 앞에 dec"로 옮기는 것이
원칙적으로 맞다 — 사라진 프레임의 참조를 미리 놓는 것뿐이다. 단 rc가 0에 닿는 경우
(= 이 참조가 마지막)는 다르다: 파라미터는 빌린 것이라 callee의 사용은 카운트되지 않으므로,
지금 해제하면 산 객체를 죽이는 셈이다. 그래서 그 경우만 rc를 1로 남겨 두고 해제를
체인 끝(래퍼의 drain)으로 미룬다. 체인 도중 rc가 옳은 값보다 커지는 일은 없고
(rc > 1이면 즉시 감소), 작아지는 일도 없다. -/
def emitTailDec (x : VarId) (n : Nat) (checked : Bool) : M Unit := do
  let v := vname x
  let body :=
    if n == 1 then
      s!"if ({v}.rc > 1) {v}.rc--; else {trampPending}.push({v});"
    else
      s!"if ({v}.rc > {n}) {v}.rc -= {n}; else \{ {v}.rc -= {n - 1}; {trampPending}.push({v}); }"
  if checked then emitLn s!"if (typeof {v} === \"object\") \{ {body} }"
  else emitLn body

/-- 꼬리 호출을 평탄화할 때, 뒤따르던 RC 명령을 호출 앞으로 옮겨 방출한다.
inc를 앞으로 옮기는 건 항상 안전하다 (체인 동안 rc가 크면 in-place 갱신을 포기할 뿐). -/
def emitHoistedRC (ops : Array TailRC) : M Unit := do
  for op in ops do
    match op with
    | .inc x n c p => unless p do emitRC x "+" n c
    | .dec x n c p => unless p do emitTailDec x n c

/-- `inc y…; dec x; k` 인접 사슬 수집 (전부 n=1·비persistent, dec는 unchecked).
inc/dec 융합의 입력이다 — 다른 명령이 끼면 융합하지 않는다. -/
def collectIncDec : FnBody → Array (VarId × Bool) →
    Option (Array (VarId × Bool) × VarId × FnBody)
  | .inc y 1 c false k, acc => collectIncDec k (acc.push (y, c))
  | .dec x 1 false false k, acc => if acc.isEmpty then none else some (acc, x, k)
  | _, _ => none

/-- inc/dec 융합 (§4.4의 JS 전용 확장): `case x`의 `.ctor` alt에서 IR의 지배적 소비 패턴

    let f_i := proj i x; …; inc f_0; …; inc f_{n-1}; dec x

은 x가 전용(rc == 1)일 때 자식 inc가 `lean_free(x)`의 자식 dec와 정확히 상쇄된다
(inc가 ctor의 객체 필드 전체를 정확히 한 번씩 커버할 때). 그 경우 x.rc = 0(죽음 표시,
회수는 GC 몫)만 남기고 inc·free를 전부 생략한다. 공유 상태(rc > 1)면 원래 의미 그대로.
C 백엔드는 free가 메모리를 반납해야 해서 못 하는 최적화다 — 여기서는 해제가 GC 몫이라
"자식 rc 순변화 0"만 보이면 순회 자체를 건너뛸 수 있다.

dec가 x의 마지막 사용이라는 것(IR 소유권 규약)과, alt의 ctor 정보(`ctorFields`)·proj
추적(`projOf`)이 전제다. 조건이 하나라도 안 맞으면 `none` — 원래 방출로 폴백한다. -/
def tryFuseIncDec (b : FnBody) : M (Option FnBody) := do
  let some (incs, x, k) := collectIncDec b #[] | return none
  let ctx ← read
  let some nFields := ctx.ctorFields[x.idx]? | return none
  if nFields != incs.size || nFields == 0 then return none
  -- inc된 변수들이 x의 필드 0..nFields-1 투영과 정확히 일치하는가 (비트마스크 커버리지)
  let mut covered : Nat := 0
  for (y, _) in incs do
    match ctx.projOf[y.idx]? with
    | some (p, i) =>
      if p == x.idx && i < nFields && !covered.testBit i then covered := covered ||| (1 <<< i)
      else return none
    | none => return none
  let incJs := incs.toList.map fun (y, c) =>
    if c then s!"if (typeof {vname y} === \"object\") {vname y}.rc++; "
    else s!"{vname y}.rc++; "
  emitLn (s!"if ({vname x}.rc === 1) {vname x}.rc = 0; " ++
          s!"else \{ {String.join incJs}{vname x}.rc--; }")
  return some k

mutual

partial def emitCase (x : VarId) (xType : IRType) (alts : Array Alt) : M Unit := do
  if alts.size == 1 then
    emitBlock alts[0]!.body
  else
    let scrut :=
      if isNumberScalar xType then vname x
      else if xType matches .usize | .uint64 then s!"Number({vname x})"
      else s!"(typeof {vname x} === \"object\" ? {vname x}.t : Number({vname x}))"
    emitLn s!"switch ({scrut}) \{"
    for i in [0:alts.size] do
      let alt := alts[i]!
      -- 마지막 alt는 default로 방출 (EmitC와 동일: 전수성 보장 + 폴스루 방지)
      match alt, i == alts.size - 1 with
      | .ctor info b, isLast =>
        emitLn (if isLast then "default: {" else s!"case {info.cidx}: \{")
        -- 이 alt 안에서 x는 해당 ctor임이 확정 — inc/dec 융합이 객체 필드 수를 쓴다
        withIndent <| withReader
          (fun c => { c with ctorFields := c.ctorFields.insert x.idx info.size })
          (emitBlock b)
        emitLn "}"
      | .default b, _ => emitLn "default: {"; withIndent (emitBlock b); emitLn "}"
    emitLn "}"

partial def emitBlock (b : FnBody) : M Unit := do
  match b with
  | .vdecl x t e k =>
    let ctx ← read
    if let .fap c ys := e then
      if let some ops := tailRCOps x k #[] then
        -- 자기 꼬리 호출: 파라미터 재대입 + continue로 루프에 흡수 (§4.6).
        -- 뒤에 RC 명령이 붙은 모양은 끌어올리기가 필요하므로 아래 바운스에 맡긴다.
        if c == ctx.currName && ops.isEmpty && !ctx.currParams.isEmpty then
          emitAssignments ctx.currParams ys
          if ctx.dispatch then emitLn "__b = 0; continue;" else emitLn "continue;"
          return
        -- 같은 SCC 안의 꼬리 호출(트램폴린 모드): 인자를 슬롯에 싣고 바운스 표식을 반환한다.
        -- 이 본체는 래퍼의 루프에서만 호출되므로 표식이 밖으로 새지 않는다 (§4.6).
        if ctx.inTramp && ctx.tramp.scc[c]? == ctx.tramp.scc[ctx.currName]? then
          if let some id := ctx.tramp.ids[c]? then
            emitHoistedRC ops
            for i in [0:ys.size] do
              emitLn s!"{trampArgSlot i} = {argToJs ys[i]!};"
            emitLn s!"{trampIdSlot} = {id};"
            emitLn s!"return {trampMark};"
            return
    emitVDecl x t e
    -- proj 추적: 이후의 inc/dec 융합 판정이 "이 변수가 어느 부모의 몇 번 필드인가"를 쓴다
    if let .proj i y := e then
      withReader (fun c => { c with projOf := c.projOf.insert x.idx (y.idx, i) }) (emitBlock k)
    else
      emitBlock k
  | .jdecl _ _ _ k => emitBlock k  -- 본문은 collectJPs가 수집, 디스패치 case로 방출
  | .set x i y k => emitLn s!"{vname x}.f{i} = {argToJs y};"; emitBlock k
  | .setTag x c k => emitLn s!"{vname x}.t = {c};"; emitBlock k
  | .uset x i y k => emitLn s!"{vname x}.f{i} = {vname y};"; emitBlock k
  | .sset x i o y _ k => emitLn s!"{vname x}.f{i + o} = {vname y};"; emitBlock k
  | .inc x n c persistent k =>
    if !persistent then
      if let some k2 ← tryFuseIncDec b then
        emitBlock k2
        return
    unless persistent do emitRC x "+" n c
    emitBlock k
  | .dec x n c persistent k =>
    unless persistent do emitRC x "-" n c
    emitBlock k
  | .del _ k => emitBlock k
  | .case _ x xType alts => emitCase x xType alts
  | .ret a => emitLn s!"return {argToJs a};"
  | .jmp j ys =>
    let some ps := (← read).jpParams[j.idx]? | throw s!"jmp to unknown join point {j.idx}"
    emitAssignments ps ys
    emitLn s!"__b = {j.idx}; continue;"
  | .unreachable => emitLn "throw new Error(\"unreachable\");"

end

/-- 함수 하나를 JS function 선언으로 방출한다.
0-파라미터 decl(닫힌 항)은 `_init_l_...()` 초기화 함수가 되고,
값 자체는 드라이버가 `var l_...` 전역 + init 체인으로 연결한다 (§4.8). -/
def emitFnDecl (d : Decl) : M Unit := do
  let .fdecl f xs _ body _ := d | return ()
  -- 인트린식 오버라이드: IR 본문 대신 runtime.js 구현으로 위임하는 래퍼 (fap/pap 양쪽 커버)
  if let some sym := Externs.fdeclOverride f then
    modify fun st => { st with used := st.used.insert f sym }
    let params := ", ".intercalate (xs.toList.map (vname ·.x))
    if xs.isEmpty then
      emitLn s!"function {initFnName f}() \{ return RT.{sym}(); }"
    else
      emitLn s!"function {jsName f}({params}) \{ return RT.{sym}({params}); }"
    return
  let jps := collectJPs body
  if jps.any (·.1 == 0) then throw s!"join point with index 0 in '{f}' (label 0 is the entry)"
  let jpMap : Std.HashMap Nat (Array Param) :=
    jps.foldl (fun m (i, ps, _) => m.insert i ps) {}
  let dispatch := !jps.isEmpty
  let isTramp := (← read).tramp.ids.contains f
  let params := ", ".intercalate (xs.toList.map (vname ·.x))
  withReader (fun c => { c with currName := f, currParams := xs, jpParams := jpMap, dispatch,
                                inTramp := isTramp }) do
    let header :=
      if xs.isEmpty then s!"function {initFnName f}() \{"
      else if isTramp then s!"function {tcFnName f}({params}) \{"
      else s!"function {jsName f}({params}) \{"
    emitLn header
    withIndent do
      if dispatch then
        -- JP 파라미터는 jmp 지점에서 대입되므로 함수 스코프에 미리 선언해야 한다 (ESM은 strict mode)
        let jpVars := jps.flatMap (fun (_, ps, _) => ps.map (vname ·.x))
        unless jpVars.isEmpty do
          emitLn s!"var {", ".intercalate jpVars.toList};"
        emitLn "var __b = 0;"
        emitLn "while (true) switch (__b) {"
        emitLn "case 0: {"
        withIndent (emitBlock body)
        emitLn "}"
        for (idx, _, jb) in jps do
          emitLn s!"case {idx}: \{"
          withIndent (emitBlock jb)
          emitLn "}"
        emitLn "}"
      else if hasSelfTail f body then
        emitLn "while (true) {"
        withIndent (emitBlock body)
        emitLn "}"
      else
        emitBlock body
    emitLn "}"
    -- 트램폴린 래퍼: 바운스를 소진하는 루프. 바깥(비-꼬리 호출·pap·export)은 전부 이쪽을
    -- 부르므로, 생 본체(`_tc_...`)는 오직 이 루프에서만 호출된다.
    -- 분기는 같은 SCC 멤버로 한정되므로 케이스마다 arity를 정확히 맞춰 직접 호출한다
    -- (테이블 폴백만 최대 arity로 통일 — 남는 인자는 JS가 그냥 무시한다).
    if isTramp then
      let info := (← read).tramp
      let members := (info.scc[f]?.bind (info.members[·]?)).getD #[]
      emitLn s!"function {jsName f}({params}) \{"
      withIndent do
        -- 이 트램폴린이 소유한 지연 dec 구간의 시작 (중첩 트램폴린은 자기 구간만 비운다)
        emitLn s!"var __d = {trampPending}.length;"
        emitLn s!"var __r = {tcFnName f}({params});"
        if members.size > trampSwitchLimit then
          let slots := ", ".intercalate ((List.range info.slots).map trampArgSlot)
          emitLn s!"while (__r === {trampMark}) __r = {trampFnTable}[{trampIdSlot}]({slots});"
        else
          -- SCC 멤버로 분기하는 switch: 케이스마다 **직접 호출**이라 인라이닝이 산다
          emitLn s!"while (__r === {trampMark}) switch ({trampIdSlot}) \{"
          withIndent do
            for i in [0:members.size] do
              let m := members[i]!
              let arity := ((← getDecl? m).map (·.params.size)).getD 0
              let args := ", ".intercalate ((List.range arity).map trampArgSlot)
              let label := if i == members.size - 1 then "default:" else s!"case {(info.ids[m]?).getD 0}:"
              emitLn s!"{label} __r = {tcFnName m}({args}); break;"
          emitLn "}"
        emitLn s!"while ({trampPending}.length > __d) \{ var __o = {trampPending}.pop(); if (--__o.rc === 0) RT.lean_free(__o); }"
        emitLn "return __r;"
      emitLn "}"

end EmitJS
