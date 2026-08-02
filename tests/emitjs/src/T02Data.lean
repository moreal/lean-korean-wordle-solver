/-! EmitJS 차등 테스트 2: 생성자/패턴 매칭/고차 함수/클로저 캡처 -/

def sumList (l : List Nat) : Nat := l.foldl (· + ·) 0

def describe : Option Nat → String
  | none => "none"
  | some 0 => "zero"
  | some (n + 1) => s!"succ {n}"

structure Point where
  x : Nat
  y : Nat

def addK (k : Nat) (l : List Nat) : List Nat := l.map (· + k)

def main : IO Unit := do
  IO.println (toString (sumList [1, 2, 3, 4, 5]))
  IO.println (describe none)
  IO.println (describe (some 0))
  IO.println (describe (some 42))
  IO.println (toString (sumList (addK 10 [1, 2, 3])))
  let p := Point.mk 3 4
  IO.println (toString (p.x * p.x + p.y * p.y))
  let pairs := [(1, "일"), (2, "이"), (3, "삼")]
  for (n, s) in pairs do
    IO.println s!"{n}: {s}"
  IO.println (toString ((List.range 20).filter (· % 3 == 0) |>.length))
