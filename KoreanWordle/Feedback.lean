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

/-- Wordle식 개수 카운팅 판정: 1차로 자리 일치(strike)를 확정해 해당 정답 자모를
소모하고, 2차로 남은 정답 자모 풀에서 왼쪽부터 ball을 소모한다. 풀에 없으면 out.
같은 자모가 strike로 모두 소모되면 다른 자리는 out이 된다.
길이가 달라도 안전하다(`answer[i]?`, `guess[j]?`). -/
def compute (guess answer : Array Char) : Array Mark := Id.run do
  -- 1차: strike로 소모되지 않은 정답 자모를 풀로 수집
  -- (`#[]` 초기값은 persistent라 첫 push가 복사를 만든다 — 후보마다 도는 경로이므로
  --  전용 빈 배열을 용량 힌트와 함께 만든다. distinct의 주석 참조)
  let mut pool : Array Char := Array.mkEmpty answer.size
  for j in [0:answer.size] do
    if guess[j]? != some answer[j]! then
      pool := pool.push answer[j]!
  -- 2차: strike는 그대로, 나머지는 풀에서 소모하며 ball/out
  let mut acc : Array Mark := Array.mkEmpty guess.size
  for i in [0:guess.size] do
    let gc := guess[i]!
    if answer[i]? == some gc then
      acc := acc.push .strike
    else if pool.contains gc then
      acc := acc.push .ball
      pool := pool.erase gc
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
