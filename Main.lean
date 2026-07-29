import KoreanWordle

open KoreanWordle
open KoreanJamo (jamoStr)

def defaultDictPath : String := "data/words.txt"
def defaultTopK : Nat := 5

/-- 사용할 자모 분해 규칙: 완전 분해(ㅐ→ㅏㅣ 포함). 꼬들 방식은 `KoreanJamo.kordle`. -/
def tables : KoreanJamo.Tables := KoreanJamo.full

/-- 자연수 파싱(코어 API 의존 최소화를 위한 자체 구현). -/
def parseNat? (s : String) : Option Nat :=
  if s.isEmpty then none
  else
    s.toList.foldl (init := some 0) fun acc c =>
      acc.bind fun n =>
        if '0' ≤ c && c ≤ '9' then some (n * 10 + (c.toNat - '0'.toNat)) else none

def joinWith (sep : String) (items : Array String) : String :=
  items.foldl (init := "") fun acc s => if acc.isEmpty then s else acc ++ sep ++ s

def errLine (stdout : IO.FS.Stream) (msg : String) : IO Unit := do
  stdout.putStrLn msg
  stdout.flush

/-- 남은 후보 수와 상위 k개 추천을 출력한다. -/
def printSuggestions (stdout : IO.FS.Stream) (k : Nat) (cands : Array Entry) : IO Unit := do
  if cands.isEmpty then
    stdout.putStrLn "후보가 없습니다 — 지금까지의 입력이 서로 모순이거나, 정답이 사전에 없습니다."
  else
    let picks := (suggest k cands).map fun (e, _) => s!"{e.word} ({jamoStr e.jamo})"
    let label := if cands.size ≤ k then "남은 후보 전부" else s!"추천 {picks.size}개"
    stdout.putStrLn s!"[후보 {cands.size}개] {label}: {joinWith ", " picks}"
  stdout.flush

/-- 자모 수 N을 물어본다. EOF면 `none`. -/
partial def askN (stdin stdout : IO.FS.Stream) (tty : Bool) : IO (Option Nat) := do
  if tty then
    stdout.putStr "자모 개수 N: "
  stdout.flush
  let raw ← stdin.getLine
  if raw.isEmpty then
    return none
  let line := raw.trimAscii.toString
  if line.isEmpty then
    askN stdin stdout tty
  else
    match parseNat? line with
    | some 0 =>
      errLine stdout "N은 1 이상의 자연수여야 합니다."
      askN stdin stdout tty
    | some n =>
      return some n
    | none =>
      errLine stdout s!"자연수를 입력하세요 (입력: '{line}')"
      askN stdin stdout tty

/-- 메인 루프: `단어 패턴` 줄을 읽어 후보를 좁히고 추천을 출력한다.
사용자 입력은 무한하므로 이 루프만 `partial`이고 도메인 로직은 전부 total이다. -/
partial def repl (stdin stdout : IO.FS.Stream) (tty : Bool) (k n : Nat)
    (cands : Array Entry) : IO UInt32 := do
  if tty then
    stdout.putStr "> "
  stdout.flush
  let raw ← stdin.getLine
  if raw.isEmpty then
    return 0
  let line := raw.trimAscii.toString
  if line.isEmpty then
    repl stdin stdout tty k n cands
  else if line == "quit" || line == "exit" || line == "q" then
    return 0
  else
    let toks := (line.splitOn " ").filter fun t => !t.isEmpty && t != "/"
    match toks with
    | [w, p] =>
      match KoreanJamo.decompose tables w with
      | none =>
        errLine stdout s!"'{w}'은(는) 한글 음절로만 이루어진 단어가 아닙니다."
        repl stdin stdout tty k n cands
      | some g =>
        if g.size != n then
          errLine stdout s!"'{w}'은(는) {g.size}자모입니다 (기대: {n}자모, 분해: {jamoStr g})"
          repl stdin stdout tty k n cands
        else
          match parsePattern p with
          | none =>
            errLine stdout s!"패턴은 s(strike)·b(ball)·o(out)로만 구성돼야 합니다 (입력: '{p}')"
            repl stdin stdout tty k n cands
          | some marks =>
            if marks.size != n then
              errLine stdout s!"패턴 길이가 {marks.size}입니다 (기대: {n})"
              repl stdin stdout tty k n cands
            else if marks.all (· == Mark.strike) then
              stdout.putStrLn "정답을 찾았습니다. 축하합니다!"
              stdout.flush
              return 0
            else
              -- 기존 후보는 이전 기록을 이미 만족하므로 최신 한 쌍으로만 증분 필터.
              let next := cands.filter fun e => compute g e.jamo == marks
              printSuggestions stdout k next
              repl stdin stdout tty k n next
    | _ =>
      errLine stdout "입력 형식: 단어 패턴   (예: 비상 oosss, '비상 / oosss'도 허용)"
      repl stdin stdout tty k n cands

def main (args : List String) : IO UInt32 := do
  let stdin ← IO.getStdin
  let stdout ← IO.getStdout
  let path := args[0]?.getD defaultDictPath
  let k := ((args[1]?.bind parseNat?).getD defaultTopK).max 1
  let dict ←
    try
      loadDict tables (System.FilePath.mk path)
    catch e =>
      IO.eprintln s!"사전 파일을 열 수 없습니다: {path} ({e})"
      IO.eprintln "먼저 scripts/fetch-words.sh 로 data/words.txt 를 만들거나, 사전 경로를 첫 인자로 지정하세요."
      return (1 : UInt32)
  let tty ← stdin.isTty
  stdout.putStrLn s!"사전 로드 완료: {dict.size}개 단어 ({path})"
  stdout.flush
  match ← askN stdin stdout tty with
  | none => return 0
  | some n =>
    let cands := dict.filter (·.jamo.size == n)
    printSuggestions stdout k cands
    repl stdin stdout tty k n cands
