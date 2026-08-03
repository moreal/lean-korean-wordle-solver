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
- extern: runtime.js 심볼로 연결, 미해결은 매니페스트에 수집 (§4.7)
-/

namespace EmitJS
open Lean Lean.IR

/-- Lean 이름 → JS 식별자. EmitC와 같은 맹글링(`l_` 접두)을 재사용해 네이티브 심볼과 1:1 대응. -/
def jsName (n : Name) : String := n.mangle

/-- 0-파라미터 decl(닫힌 항)의 값을 만드는 초기화 함수 이름.
맹글링이 `_`를 이스케이프하므로 `_init_` 접두는 어떤 `l_...`와도 충돌하지 않는다. -/
def initFnName (n : Name) : String := "_init_" ++ jsName n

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
      | .ctor info b, false => emitLn s!"case {info.cidx}: \{"; withIndent (emitBlock b); emitLn "}"
      | .ctor _ b, true | .default b, _ => emitLn "default: {"; withIndent (emitBlock b); emitLn "}"
    emitLn "}"

partial def emitBlock (b : FnBody) : M Unit := do
  match b with
  | .vdecl x t e k =>
    let ctx ← read
    -- 자기 꼬리 호출: 파라미터 재대입 + continue로 루프에 흡수 (§4.6)
    if let .fap c ys := e then
      if let .ret (.var r) := k then
        if c == ctx.currName && r == x && !ctx.currParams.isEmpty then
          emitAssignments ctx.currParams ys
          if ctx.dispatch then emitLn "__b = 0; continue;" else emitLn "continue;"
          return
    emitVDecl x t e
    emitBlock k
  | .jdecl _ _ _ k => emitBlock k  -- 본문은 collectJPs가 수집, 디스패치 case로 방출
  | .set x i y k => emitLn s!"{vname x}.f{i} = {argToJs y};"; emitBlock k
  | .setTag x c k => emitLn s!"{vname x}.t = {c};"; emitBlock k
  | .uset x i y k => emitLn s!"{vname x}.f{i} = {vname y};"; emitBlock k
  | .sset x i o y _ k => emitLn s!"{vname x}.f{i + o} = {vname y};"; emitBlock k
  | .inc x n c persistent k =>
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
  withReader (fun c => { c with currName := f, currParams := xs, jpParams := jpMap, dispatch }) do
    let header :=
      if xs.isEmpty then s!"function {initFnName f}() \{"
      else
        let params := ", ".intercalate (xs.toList.map (vname ·.x))
        s!"function {jsName f}({params}) \{"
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

end EmitJS
