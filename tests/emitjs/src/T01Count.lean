/-! EmitJS 차등 테스트 1: Nat 산술 + 자기 꼬리 재귀 (루프 흡수 검증) -/

def count (n acc : Nat) : Nat :=
  match n with
  | 0 => acc
  | m + 1 => count m (acc + 1)

def fib (n : Nat) : Nat :=
  match n with
  | 0 => 0
  | 1 => 1
  | m + 2 => fib m + fib (m + 1)

def main : IO Unit := do
  IO.println (toString (count 100000 0))
  IO.println (toString (fib 25))
  IO.println (toString (2 ^ 100))
  IO.println (toString (12345 * 6789 - 100))
