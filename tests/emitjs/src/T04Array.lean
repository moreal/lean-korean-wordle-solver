/-! EmitJS 차등 테스트 4: Array — RC 의미론 (EMIT_JS_PLAN.md §6-3)
공유 배열 갱신은 복사(관찰 가능한 순수성), 비공유는 제자리 갱신이어야 한다.
결과가 인터프리터와 같으면 copy-on-write가 지켜진 것. -/

def bumpAll (a : Array Nat) : Array Nat := Id.run do
  let mut r := a
  for i in [0:r.size] do
    r := r.set! i (r[i]! + 1)
  return r

def main : IO Unit := do
  let a := (Array.range 10).map (· * 10)
  let b := bumpAll a          -- a는 공유 상태 → 내부적으로 복사되어야 함
  IO.println (toString a)     -- 원본이 살아 있는지 (순수성)
  IO.println (toString b)
  -- 비공유 체인: 제자리 갱신 fast path (성능은 §6-3에서 별도 확인)
  let c := bumpAll (bumpAll (Array.range 5))
  IO.println (toString c)
  let big := Array.range 50000
  let big := bumpAll big
  IO.println (toString (big.foldl (· + ·) 0))
  IO.println (toString (a.push 999))
  IO.println (toString ((#[3, 1, 2] : Array Nat).qsort (· < ·)))
