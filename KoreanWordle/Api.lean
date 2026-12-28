import Lean.Data.Json
import KoreanJamo
import KoreanWordle.Feedback
import KoreanWordle.Solver

/-!
Web API의 순수 JSON 입출력 로직. IO가 없어 `#guard`로 테스트할 수 있고,
`WebMain.lean`은 HTTP 송수신만 담당한다.
-/

namespace KoreanWordle.Api

open Lean (Json toJson)
open KoreanJamo (Tables jamoStr decompose)

/-- 오류 응답: `{"error": msg}`. -/
def errJson (msg : String) : Json :=
  Json.mkObj [("error", Json.str msg)]

private def getStrField (j : Json) (key : String) : Except String String :=
  ((j.getObjVal? key).bind (·.getStr?)).mapError
    fun _ => s!"요청에 문자열 필드 '{key}'가 필요합니다"

/-- `{"word": "무상"}` → `{"word": "무상", "jamo": "ㅁㅜㅅㅏㅇ", "size": 5}`.
UI가 패턴 입력용 자모 타일을 그릴 때 쓴다. -/
def handleDecompose (t : Tables) (req : Json) : Json :=
  match getStrField req "word" with
  | .error e => errJson e
  | .ok w =>
    match decompose t w with
    | none => errJson s!"'{w}'은(는) 한글 음절로만 이루어진 단어가 아닙니다"
    | some g => Json.mkObj [
        ("word", Json.str w),
        ("jamo", Json.str (jamoStr g)),
        ("size", toJson g.size)]

private def parseGuess (t : Tables) (step : Json) : Except String (Array Char) := do
  if let .ok jamo := getStrField step "jamo" then
    return jamo.toList.toArray
  let w ← getStrField step "word"
  let some g := decompose t w
    | throw s!"'{w}'은(는) 한글 음절로만 이루어진 단어가 아닙니다"
  return g

/-- 기록 한 건(`{"word" 또는 "jamo": …, "pattern": …}`)을 검증하고 (자모, 판정) 쌍으로 바꾼다. -/
private def parseStep (t : Tables) (n : Nat) (step : Json) :
    Except String (Array Char × Array Mark) := do
  let g ← parseGuess t step
  let p ← getStrField step "pattern"
  if g.size != n then
    throw s!"'{jamoStr g}'은(는) {g.size}자모입니다 (기대: {n}자모)"
  let some marks := parsePattern p
    | throw s!"패턴은 s(strike)·b(ball)·o(out)로만 구성돼야 합니다 (입력: '{p}')"
  if marks.size != n then
    throw s!"패턴 길이가 {marks.size}입니다 (기대: {n})"
  return (g, marks)

/-- `{"jamo": "ㅁㅜㅅㅏㅇ"}` → `{"word": "무상"}`. 사전에 없는 자모 열이면 `{"word": null}`. -/
def handleFindWord (dict : Array Entry) (req : Json) : Json :=
  match getStrField req "jamo" with
  | .error e => errJson e
  | .ok jamo =>
    let target := jamo.toList.toArray
    let word := (dict.find? (·.jamo == target)).map (·.word)
    Json.mkObj [("word", toJson word)]

private def suggestCore (t : Tables) (dict : Array Entry) (req : Json) :
    Except String Json := do
  let n ← ((req.getObjVal? "n").bind (·.getNat?)).mapError
    fun _ => "요청에 자모 개수 n(자연수)이 필요합니다"
  if n == 0 then
    throw "n은 1 이상이어야 합니다"
  let k := (((req.getObjVal? "k").bind (·.getNat?)).toOption.getD 5).max 1
  let histJ ← match req.getObjVal? "history" with
    | .error _ => pure #[]
    | .ok h => h.getArr?.mapError fun _ => "history는 배열이어야 합니다"
  let hist ← histJ.mapM (parseStep t n)
  let cands := dict.filter fun e => e.jamo.size == n && consistentWith hist e.jamo
  let top := suggest k cands
  return Json.mkObj [
    ("total", toJson cands.size),
    ("suggestions", Json.arr (top.map fun (e, score) => Json.mkObj [
      ("word", Json.str e.word),
      ("jamo", Json.str (jamoStr e.jamo)),
      ("score", toJson score)]))]

/-- `{"n": 5, "k": 5, "history": [{"word": "비상", "pattern": "oosss"}, …]}` →
`{"total": 후보 수, "suggestions": [{"word", "jamo", "score"}, …]}`.
기록의 추측은 `"word"` 대신 `"jamo": "ㅂㅣㅅㅏㅇ"`으로도 줄 수 있다.
매 요청에 전체 기록을 받는 무상태 방식이라 서버에 세션이 없다. -/
def handleSuggest (t : Tables) (dict : Array Entry) (req : Json) : Json :=
  match suggestCore t dict req with
  | .ok res => res
  | .error msg => errJson msg

end KoreanWordle.Api
