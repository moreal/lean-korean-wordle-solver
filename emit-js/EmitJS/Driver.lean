import Lean
import EmitJS.Emit

/-!
# EmitJS.Driver — .olean 로드, IR 수집, 도달성 폐포, 출력 조립

컴파일러 내부(불안정) API와의 접촉면은 전부 이 파일에 격리한다 (EMIT_JS_PLAN.md §7).

v4.31 사정: 모듈 시스템을 쓰는 코어 모듈은 IR 본문이 `.olean` 본체가 아닌 별도 `.ir`
파트에 있다. `importModules`의 기본 `level := .private`가 모든 모듈의 `.ir`을 로드하므로,
인터프리터와 같은 순서(모듈 .ir 엔트리 → 모듈 엔트리 → 로컬 상태)로 검색하면
stdlib을 포함한 전체 IR 본문을 얻을 수 있다.
-/

namespace EmitJS
open Lean Lean.IR

/-- 인터프리터(`findInterpDecl`)와 같은 검색 순서의 IR Decl 조회 -/
def findIRDecl (env : Environment) (n : Name) : Option Decl :=
  let sorted := fun (decls : Array Decl) =>
    decls.binSearch (Decl.extern n #[] default default)
      (fun a b => Name.quickLt a.name b.name)
  match env.getModuleIdxFor? n with
  | some modIdx =>
    (sorted (declMapExt.getModuleIREntries env modIdx)).orElse fun _ =>
      sorted (declMapExt.getModuleEntries env modIdx)
  | none => (declMapExt.getState env).find? n

/-- `initialize`/`implemented_by` 스텁의 초기화 함수 조회 (regularInitAttr, .ir 파트 포함) -/
def findInitFn (env : Environment) (n : Name) : Option Name :=
  match regularInitAttr.getParam? env n with
  | some fn => some fn
  | none =>
    match env.getModuleIdxFor? n with
    | some modIdx =>
      let find := fun (entries : Array (Name × Name)) =>
        (entries.find? (·.1 == n)).map (·.2)
      (find (regularInitAttr.ext.getModuleIREntries env modIdx)).orElse fun _ =>
        find (regularInitAttr.ext.getModuleEntries env modIdx)
    | none => none

/-- 본문이 참조하는 함수 이름(fap/pap 대상) 수집 -/
partial def collectRefs (b : FnBody) (acc : NameSet) : NameSet :=
  match b with
  | .vdecl _ _ e k =>
    let acc := match e with
      | .fap c _ | .pap c _ => acc.insert c
      | _ => acc
    collectRefs k acc
  | .jdecl _ _ v k => collectRefs k (collectRefs v acc)
  | .case _ _ _ alts => alts.foldl (fun acc a => collectRefs a.body acc) acc
  | .ret _ | .jmp _ _ | .unreachable => acc
  | other => collectRefs other.body acc

/-- 꼬리 호출 대상 수집 — 방출기(`tailCall?`)와 같은 모양 판정을 쓴다.

자기 호출은 `self`에 따로 모은다: RC 명령 없이 곧장 `ret`인 자기 꼬리 호출은 방출기가
루프로 흡수하므로 트램폴린이 필요 없지만, RC 명령이 뒤따르면 (끌어올리기가 필요해서)
루프로 흡수되지 않고 스택을 먹는다. 그런 자기 호출만 사이클로 친다. -/
partial def collectTailCalls (owner : Name) (b : FnBody) (acc : NameSet) : NameSet :=
  match tailCall? b with
  | some (c, _, ops) => if c == owner && ops.isEmpty then acc else acc.insert c
  | none =>
    match b with
    | .jdecl _ _ v k => collectTailCalls owner k (collectTailCalls owner v acc)
    | .case _ _ _ alts => alts.foldl (fun acc a => collectTailCalls owner a.body acc) acc
    | .ret _ | .jmp _ _ | .unreachable => acc
    | other => collectTailCalls owner other.body acc

def declRefs (d : Decl) : NameSet :=
  match d with
  | .fdecl _ _ _ body _ => collectRefs body {}
  | .extern .. => {}

/-- `initialize`/`implemented_by` 스텁: 본문 전체가 unreachable인 0-파라미터 fdecl -/
def isInitStub : Decl → Bool
  | .fdecl _ _ _ .unreachable _ => true
  | _ => false

structure Reachable where
  declMap : Std.HashMap Name Decl := {}
  /-- init 스텁 → 초기화 IO 액션 decl -/
  initFns : Std.HashMap Name Name := {}
  /-- IR을 찾지 못한 이름 → 사유 -/
  unresolved : Array (Name × String) := #[]

/-- 루트에서 fap/pap 그래프를 BFS로 닫는다. extern은 잎, init 스텁은 초기화 함수로 확장. -/
partial def reachableClosure (env : Environment) (roots : Array Name) : Reachable := Id.run do
  let mut r : Reachable := {}
  let mut work : Array Name := roots
  let mut seen : NameSet := {}
  while !work.isEmpty do
    let n := work.back!
    work := work.pop
    if seen.contains n then continue
    seen := seen.insert n
    match findIRDecl env n with
    | none => r := { r with unresolved := r.unresolved.push (n, "no IR decl found") }
    | some d =>
      r := { r with declMap := r.declMap.insert n d }
      if (Externs.fdeclOverride n).isSome then
        -- 인트린식 오버라이드: 본문을 방출하지 않으므로 본문의 참조도 따라가지 않는다
        pure ()
      else if isInitStub d then
        match findInitFn env n with
        | some fn =>
          r := { r with initFns := r.initFns.insert n fn }
          work := work.push fn
        | none =>
          r := { r with unresolved := r.unresolved.push (n, "stub without initializer (implemented_by?)") }
      else
        for ref in declRefs d do
          if !seen.contains ref then work := work.push ref
  return r

/-- `orderGlobals`의 DFS. 상태 = (방문 집합, 후위 순서 누적). -/
partial def orderVisit (r : Reachable) (n : Name) (st : NameSet × Array Name) : NameSet × Array Name :=
  if st.1.contains n then st
  else
    let st := (st.1.insert n, st.2)
    match r.declMap[n]? with
    | none => st
    | some d =>
      let deps : NameSet := match r.initFns[n]? with
        | some fn => (declRefs d).insert fn
        | none => declRefs d
      let st := deps.foldl (fun st dep => orderVisit r dep st) st
      match d with
      | .fdecl _ xs _ _ _ => if xs.isEmpty then (st.1, st.2.push n) else st
      | _ => st

/-- 닫힌 항(0-파라미터 fdecl) 초기화 순서: 참조 그래프 DFS 후위 순서.
함수 호출을 경유한 간접 의존까지 포함해 의존 대상이 먼저 온다. -/
def orderGlobals (r : Reachable) : Array Name := Id.run do
  let globals := (r.declMap.toArray.filterMap fun (n, d) =>
    match d with
    | .fdecl _ xs _ _ _ => if xs.isEmpty then some n else none
    | _ => none).qsort Name.quickLt
  -- 이름순으로 돌아 출력을 결정적으로 만든다
  let mut st : NameSet × Array Name := ({}, #[])
  for g in globals do
    st := orderVisit r g st
  return st.2

/-- 꼬리 호출 그래프에서 **사이클에 놓인** 함수 집합 = 트램폴린이 필요한 함수 (§4.6).

사이클 밖의 꼬리 호출은 그냥 두어도 된다: 꼬리 사슬은 사이클이 없으면 SCC DAG를
따라 내려가기만 하므로 스택 깊이가 함수 개수로 상수 한정된다. 반대로 사이클에 놓인
함수는 입력에 비례해 스택이 자라므로 (JS엔 꼬리 호출 제거가 없다) 바운스로 평탄화한다.

노드는 "본문을 방출하는 파라미터 있는 fdecl"만 — 0-파라미터(닫힌 항)는 호출이 아니라
전역 변수 참조로 방출되고, 인트린식 오버라이드는 본문 대신 런타임 구현이 나간다. -/
partial def tailCallInfo (declMap : Std.HashMap Name Decl) : TrampInfo := Id.run do
  let isNode := fun (n : Name) =>
    match declMap[n]? with
    | some (.fdecl _ xs _ _ _) => !xs.isEmpty && (Externs.fdeclOverride n).isNone
    | _ => false
  let mut adj : Std.HashMap Name (Array Name) := {}
  for (n, d) in declMap.toArray do
    if let .fdecl _ _ _ body _ := d then
      if isNode n then
        adj := adj.insert n ((collectTailCalls n body {}).toArray.filter isNode)
  -- 꼬리 간선만 따라간 도달 집합
  let reachFrom := fun (n : Name) => Id.run do
    let mut work := adj[n]?.getD #[]
    let mut seen : NameSet := {}
    while !work.isEmpty do
      let m := work.back!
      work := work.pop
      if !seen.contains m then
        seen := seen.insert m
        work := work ++ (adj[m]?.getD #[])
    return seen
  -- 이름순으로 돌아 id·SCC 번호를 결정적으로 매긴다
  let nodes := (adj.toArray.map (·.1)).qsort Name.quickLt
  let reach : Std.HashMap Name NameSet := nodes.foldl (fun m n => m.insert n (reachFrom n)) {}
  let cyclic := nodes.filter fun n => (reach[n]!).contains n
  let mut info : TrampInfo := {}
  for (n, i) in cyclic.zipIdx do
    info := { info with ids := info.ids.insert n i }
  let mut sccOf : Std.HashMap Name Nat := {}
  let mut next := 0
  for n in cyclic do
    if sccOf.contains n then continue
    -- 서로 도달 가능한 것들이 한 SCC (사이클 위의 노드끼리라 중간 노드도 전부 사이클 위다)
    let mem := cyclic.filter fun m => m == n || ((reach[n]!).contains m && (reach[m]!).contains n)
    for m in mem do sccOf := sccOf.insert m next
    info := { info with members := info.members.insert next mem }
    next := next + 1
  let slots := cyclic.foldl (init := 0) fun acc n =>
    max acc ((declMap[n]?.map (·.params.size)).getD 0)
  let needTable := info.members.toArray.any fun (_, mem) => mem.size > trampSwitchLimit
  return { info with scc := sccOf, slots, needTable }

structure EmitOptions where
  roots : Array Name
  /-- main 존재 시 `run(argv)`를 내보내고, exe면 자동 실행 에필로그 추가 -/
  exe : Bool := false
  runtimePath : String := "./runtime.js"
  /-- 상호 꼬리 호출을 트램폴린으로 평탄화 (§4.6) -/
  trampoline : Bool := false

structure EmitOutput where
  js : String
  usedExterns : Array (Name × String)
  missingExterns : Array (Name × String)
  unresolved : Array (Name × String)
  declCount : Nat
  /-- 트램폴린 모드에서 바운스로 방출된 함수들 (꼬리 호출 사이클 구성원) -/
  trampolined : Array Name := #[]

def renderManifest (o : EmitOutput) : String := Id.run do
  let mut s := s!"emitted {o.declCount} declarations, {o.usedExterns.size} externs\n"
  unless o.trampolined.isEmpty do
    s := s ++ s!"trampolined {o.trampolined.size} declarations (tail-call cycles):\n"
    for n in o.trampolined do
      s := s ++ s!"  {n}\n"
  unless o.missingExterns.isEmpty do
    s := s ++ s!"MISSING externs ({o.missingExterns.size}):\n"
    for (n, why) in o.missingExterns do
      s := s ++ s!"  {n} — {why}\n"
  unless o.unresolved.isEmpty do
    s := s ++ s!"UNRESOLVED decls ({o.unresolved.size}):\n"
    for (n, why) in o.unresolved do
      s := s ++ s!"  {n} — {why}\n"
  return s

def emitProgram (env : Environment) (opts : EmitOptions) : Except String EmitOutput := do
  let r := reachableClosure env opts.roots
  let tramp := if opts.trampoline then tailCallInfo r.declMap else {}
  -- id 순 = 이름순 (tailCallInfo가 그렇게 매긴다)
  let trampolined := (tramp.ids.toArray.qsort (fun a b => a.2 < b.2)).map (·.1)
  let ctx : Ctx := { declMap := r.declMap, tramp }
  let act : M Unit := do
    emitLn "// generated by emit-js — do not edit"
    emitLn s!"import * as RT from {jsStrLit opts.runtimePath};"
    emitLn ""
    -- 트램폴린 상태 (§4.6): 바운스 표식 + 다음 호출 대상 + 인자 슬롯.
    -- 표식은 이 모듈 안에서만 만들어지는 고유 객체라 Lean 값과 절대 같지 않고,
    -- 슬롯은 바운스 직후 즉시(다른 코드가 끼어들 틈 없이) 읽히므로 전역 재사용이 안전하다.
    unless trampolined.isEmpty do
      emitLn s!"const {trampMark} = \{ t: -2, rc: Infinity };"
      let slots := (List.range tramp.slots).map trampArgSlot
      emitLn s!"var {trampIdSlot} = 0, {", ".intercalate slots};"
      emitLn s!"const {trampPending} = [];"
      if tramp.needTable then
        emitLn s!"const {trampFnTable} = [{", ".intercalate (trampolined.toList.map tcFnName)}];"
      emitLn ""
    -- 함수 선언 (JS hoisting 덕에 순서 무관; 이름순으로 결정적 출력)
    let decls := r.declMap.toArray.qsort (fun a b => Name.quickLt a.1 b.1)
    for (n, d) in decls do
      if let .fdecl _ _ _ _ _ := d then
        if r.initFns.contains n then continue  -- init 스텁: 본문 없음, 전역 변수로만 존재
        emitFnDecl d
    -- 닫힌 항 전역
    let globals := orderGlobals r
    unless globals.isEmpty do
      emitLn ""
      emitLn ("var " ++ ", ".intercalate (globals.toList.map jsName) ++ ";")
    emitLn ""
    emitLn "var __initialized = false;"
    emitLn "export function initialize() {"
    withIndent do
      emitLn "if (__initialized) return; __initialized = true;"
      for g in globals do
        match r.initFns[g]? with
        | some fn =>
          emitLn s!"{jsName g} = RT.__io_check({jsName fn}(0), {jsStrLit g.toString});"
        | none =>
          emitLn s!"{jsName g} = {initFnName g}();"
        emitLn s!"RT.lean_mark_persistent({jsName g});"
    emitLn "}"
    -- 루트 export: JS에서 Lean 이름 문자열로 접근한다.
    -- 0-파라미터 루트(닫힌 항)는 initialize() 후에야 값이 생기므로 getter로 방출.
    emitLn ""
    emitLn "export const roots = {"
    withIndent do
      for root in opts.roots do
        match r.declMap[root]? with
        | some (.fdecl _ xs _ _ _) =>
          if xs.isEmpty then
            emitLn s!"get [{jsStrLit root.toString}]() \{ return {jsName root}; },"
          else
            emitLn s!"[{jsStrLit root.toString}]: {jsName root},"
        | _ => pure ()
    emitLn "};"
    -- main 러너
    if r.declMap.contains `main then
      let arity := (r.declMap[`main]?.map (·.params.size)).getD 2
      emitLn ""
      emitLn "export function run(argv = []) {"
      withIndent do
        emitLn "initialize();"
        emitLn "let args = 0;"
        emitLn "for (let i = argv.length - 1; i >= 0; i--) args = { t: 1, rc: 1, n: 2, f0: RT.lean_mk_string(argv[i]), f1: args };"
        emitLn (if arity == 2 then "const res = l_main(args, 0);" else "const res = l_main(args);")
        emitLn "if (RT.tag(res) === 0) { const v = res.f0; return typeof v === \"number\" ? v : 0; }"
        emitLn "RT.lean_io_result_show_error(res);"
        emitLn "return 1;"
      emitLn "}"
      if opts.exe then
        emitLn ""
        emitLn "if (typeof process !== \"undefined\") process.exit(run(process.argv.slice(2)));"
  match (act ctx).run {} with
  | .ok _ st =>
    -- 로드 시점 심볼 검증(§4.7)은 사용 심볼 목록이 확정된 뒤에 삽입한다
    let syms := (st.used.toArray.map (·.2)).qsort (· < ·)
    let syms := syms.foldl (fun (acc : Array String) s =>
      if acc.back? == some s then acc else acc.push s) #[]
    let check := s!"RT.__check([{", ".intercalate (syms.toList.map jsStrLit)}]);\n"
    let pieces := st.out
    -- import 줄(인덱스 0,1) 직후에 검증 호출을 끼워 넣는다
    let js := String.join (pieces.toList.take 2) ++ check ++ String.join (pieces.toList.drop 2)
    return {
      js
      usedExterns := st.used.toArray.qsort (fun a b => Name.quickLt a.1 b.1)
      missingExterns := st.missing.toArray.qsort (fun a b => Name.quickLt a.1 b.1)
      unresolved := r.unresolved
      declCount := r.declMap.size
      trampolined
    }
  | .error e _ => throw e

end EmitJS
