namespace KoreanWordle

/-- 한 위치에 대한 판정 결과. -/
inductive Mark
  /-- 자리까지 일치 (green) -/
  | strike
  /-- 정답에 포함되지만 다른 자리 (yellow) -/
  | ball
  /-- 정답에 미포함 (gray) -/
  | out
  deriving BEq, Repr

namespace Mark

def ofChar? : Char → Option Mark
  | 's' | 'S' => some .strike
  | 'b' | 'B' => some .ball
  | 'o' | 'O' => some .out
  | _ => none

def toChar : Mark → Char
  | .strike => 's'
  | .ball => 'b'
  | .out => 'o'

end Mark

/-- set 기반 판정: 위치 i의 추측 자모가 정답의 같은 위치와 같으면 strike,
정답 어딘가에 있으면 ball, 없으면 out. 게임이 Wordle식 중복 카운팅을 쓴다면
이 함수만 교체하면 된다. 길이가 달라도 안전하다(`answer[i]?`). -/
def compute (guess answer : Array Char) : Array Mark := Id.run do
  let mut acc : Array Mark := #[]
  for i in [0:guess.size] do
    let gc := guess[i]!
    if answer[i]? == some gc then
      acc := acc.push .strike
    else if answer.contains gc then
      acc := acc.push .ball
    else
      acc := acc.push .out
  return acc

/-- "oosss" 같은 패턴 문자열을 파싱한다. s/b/o 외 문자가 있으면 `none`. -/
def parsePattern (s : String) : Option (Array Mark) :=
  (s.toList.mapM Mark.ofChar?).map List.toArray

/-- 후보 `cand`를 정답이라 가정했을 때 지금까지의 모든 (추측, 패턴) 기록이
재현되는지 검사한다. green 유지·yellow 재배치·gray 배제가 전부 여기서 강제된다. -/
def consistentWith (hist : Array (Array Char × Array Mark)) (cand : Array Char) : Bool :=
  hist.all fun (g, p) => compute g cand == p

end KoreanWordle
