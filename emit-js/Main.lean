import EmitJS

/-!
emitjs CLI — .olean에서 IR을 읽어 JavaScript(ESM)를 방출한다.

사용법:
  emitjs [--path dir]* [--root name]* [--out file.mjs] [--runtime rel] [--exe] Module+

  --path dir     .olean 검색 경로 추가 (예: ../.lake/build/lib/lean)
  --root name    도달성 폐포의 루트 decl (기본: main)
  --out file     출력 파일 (기본: out.mjs)
  --runtime rel  방출 파일이 import할 runtime.js 상대 경로 (기본: ./runtime.js)
  --exe          Node에서 직접 실행하는 에필로그 추가 (process.exit(run(argv)))
  --trampoline   상호 꼬리 재귀를 트램폴린으로 평탄화 (JS 스택 소모 제거)
-/

open Lean

structure Args where
  paths : Array String := #[]
  roots : Array Name := #[]
  out : String := "out.mjs"
  runtime : String := "./runtime.js"
  exe : Bool := false
  trampoline : Bool := false
  modules : Array Name := #[]

partial def parseArgs : List String → Args → Except String Args
  | [], a => .ok a
  | "--path" :: p :: rest, a => parseArgs rest { a with paths := a.paths.push p }
  | "--root" :: r :: rest, a => parseArgs rest { a with roots := a.roots.push r.toName }
  | "--out" :: o :: rest, a => parseArgs rest { a with out := o }
  | "--runtime" :: r :: rest, a => parseArgs rest { a with runtime := r }
  | "--exe" :: rest, a => parseArgs rest { a with exe := true }
  | "--trampoline" :: rest, a => parseArgs rest { a with trampoline := true }
  | m :: rest, a =>
    if m.startsWith "--" then .error s!"unknown flag: {m}"
    else parseArgs rest { a with modules := a.modules.push m.toName }

def main (argv : List String) : IO UInt32 := do
  let args ← match parseArgs argv {} with
    | .ok a => pure a
    | .error e => IO.eprintln e; return 1
  if args.modules.isEmpty then
    IO.eprintln "usage: emitjs [--path dir]* [--root name]* [--out file.mjs] [--exe] [--trampoline] Module+"
    return 1
  initSearchPath (← findSysroot)
  searchPathRef.modify fun sp => sp ++ args.paths.toList.map System.FilePath.mk
  let env ← importModules (args.modules.map fun m => { module := m }) {}
  let roots := if args.roots.isEmpty then #[`main] else args.roots
  for r in roots do
    if (EmitJS.findIRDecl env r).isNone then
      IO.eprintln s!"root decl '{r}' has no IR in imported modules"
      return 1
  match EmitJS.emitProgram env { roots, exe := args.exe, runtimePath := args.runtime, trampoline := args.trampoline } with
  | .error e => IO.eprintln s!"emit error: {e}"; return 1
  | .ok out => do
    IO.FS.writeFile args.out out.js
    IO.eprintln (EmitJS.renderManifest out)
    IO.eprintln s!"wrote {args.out}"
    return (if out.missingExterns.isEmpty && out.unresolved.isEmpty then 0 else 2)
