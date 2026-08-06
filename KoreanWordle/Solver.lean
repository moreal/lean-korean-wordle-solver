import Std.Data.HashMap
import KoreanJamo
import KoreanWordle.Feedback

namespace KoreanWordle

open KoreanJamo (Tables)

/-- 사전 항목: 원 단어와 자모 분해 결과. -/
structure Entry where
  word : String
  jamo : Array Char
  /-- 서로 다른 자모만 모은 것(점수 계산용). 로드 시 1회 계산해 매 턴 재사용. -/
  uniq : Array Char
  deriving Repr

/-- 등장 순서를 유지하며 중복 제거. 자모 열은 짧아 선형 탐색으로 충분하다.
초기값을 `#[]`(persistent 리터럴)로 주면 첫 push가 매번 복사를 만들므로,
전용(rc=1) 빈 배열을 용량 힌트와 함께 새로 만든다 — 단어 수십만 개가 지나는 경로다. -/
def distinct (js : Array Char) : Array Char :=
  js.foldl (init := Array.mkEmpty js.size) fun a c => if a.contains c then a else a.push c

def Entry.ofWord? (t : Tables) (w : String) : Option Entry :=
  (KoreanJamo.decompose t w).map fun js => { word := w, jamo := js, uniq := distinct js }

/-- 줄 목록에서 사전을 만든다. 앞뒤 공백 제거 후 빈 줄과
분해 불가(한글 음절 외 문자 포함) 항목은 건너뛴다. -/
def parseDict (t : Tables) (lines : Array String) : Array Entry :=
  lines.foldl (init := #[]) fun acc line =>
    let w := line.trimAscii.toString
    if w.isEmpty then acc
    else
      match Entry.ofWord? t w with
      | some e => acc.push e
      | none => acc

def loadDict (t : Tables) (path : System.FilePath) : IO (Array Entry) := do
  return parseDict t (← IO.FS.lines path)

/-- 각 자모가 몇 개의 후보 단어에 포함되는지 센다(단어당 1회). -/
def freqMap (cands : Array Entry) : Std.HashMap Char Nat :=
  cands.foldl (init := ({} : Std.HashMap Char Nat)) fun m e =>
    e.uniq.foldl (init := m) fun m c => m.insert c (m.getD c 0 + 1)

/-- 단어 점수 = 서로 다른 자모들의 빈도 합. 중복 자모는 1회만 기여하므로
힌트가 없을 때는 자모가 겹치지 않으면서 흔한 자모를 많이 덮는 단어가 상위에 온다. -/
def score (freq : Std.HashMap Char Nat) (e : Entry) : Nat :=
  e.uniq.foldl (init := 0) fun s c => s + freq.getD c 0

/-- 후보를 점수 내림차순(동점은 단어 오름차순)으로 정렬해 상위 k개를 돌려준다.
`Array.qsort`는 불안정 정렬이므로 tiebreak을 명시해 출력을 결정적으로 만든다. -/
def suggest (k : Nat) (cands : Array Entry) : Array (Entry × Nat) :=
  let freq := freqMap cands
  let scored := cands.map fun e => (e, score freq e)
  let sorted := scored.qsort fun a b =>
    a.2 > b.2 || (a.2 == b.2 && a.1.word < b.1.word)
  sorted.extract 0 k

end KoreanWordle
