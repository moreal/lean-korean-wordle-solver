/-! 트램폴린 모드 오버헤드 측정용 마이크로벤치.

상호 꼬리 재귀(`isEven`/`isOdd`)를 `depth` 깊이로 `iters`번 돈다. 깊이를 JS 스택
한계 아래로 잡으면 **트램폴린 없이도** 돌아가므로, 같은 프로그램을 두 모드로 방출해
"바운스 vs 일반 호출"을 그대로 비교할 수 있다.

  lake env lean -o BUILD/TrampBench.olean tests/emitjs/bench/TrampBench.lean
  emitjs --path BUILD --root main --out b.mjs --exe [--trampoline] TrampBench
  node b.mjs <iters> <depth>

깊이를 크게(> ~1만) 주면 트램폴린 없는 쪽은 "Maximum call stack size exceeded"로 죽는다. -/

mutual
  partial def isEven (n : Nat) : Bool := if n == 0 then true else isOdd (n - 1)
  partial def isOdd (n : Nat) : Bool := if n == 0 then false else isEven (n - 1)
end

partial def loop (iters depth acc : Nat) : Nat :=
  if iters == 0 then acc
  else
    -- 깊이를 한 칸씩 흔들어 결과가 상수로 접히지 않게 한다
    let d := depth + iters % 2
    loop (iters - 1) depth (if isEven d then acc + 1 else acc)

def main (args : List String) : IO UInt32 := do
  let iters := (args[0]?.bind String.toNat?).getD 2000
  let depth := (args[1]?.bind String.toNat?).getD 4000
  IO.println s!"iters={iters} depth={depth} even={loop iters depth 0}"
  return 0
