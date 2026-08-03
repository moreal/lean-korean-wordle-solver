import Std.Data.HashMap

/-! EmitJS 차등 테스트 5: 하이브리드 수 표현(≤2^53-1 Number / 초과 BigInt)의 경계.

2^53 경계를 넘나드는 산술·비교·비트 연산, Int의 음수 경계, USize/UInt64 랩어라운드,
멀티바이트 String.Pos, 큰 키 HashMap이 네이티브와 자릿수 하나까지 같아야 한다. -/

def maxSafe : Nat := 9007199254740991   -- 2^53 - 1

def natCases : List Nat := [
  0, 1, maxSafe, maxSafe + 1, maxSafe + 2,
  2 ^ 53, 2 ^ 54, 2 ^ 60 + 987654321, 2 ^ 100]

def main : IO Unit := do
  -- 경계 산술: 덧셈/뺄셈으로 경계를 넘었다가 되돌아와도 값·동등성이 유지되는가
  IO.println s!"add-cross: {maxSafe + 1} {maxSafe + maxSafe}"
  IO.println s!"sub-back: {(maxSafe + 5) - 7} {(2 ^ 54) - (2 ^ 54 - 5)}"
  IO.println s!"sub-trunc: {(3 : Nat) - 10} {maxSafe - (maxSafe + 1)}"
  IO.println s!"mul-cross: {94906265 * 94906266} {(2 ^ 27) * (2 ^ 27)}"
  IO.println s!"div: {(2 ^ 53 - 1) / 2} {(2 ^ 60) / (2 ^ 8)} {(2 ^ 100) / (2 ^ 47)} {(5 : Nat) / 0}"
  IO.println s!"mod: {(2 ^ 53 - 1) % 7} {(2 ^ 64 + 3) % (2 ^ 53 + 1)} {(7 : Nat) % 0}"
  IO.println s!"pow-gcd-log2: {3 ^ 40} {Nat.gcd (2 ^ 58) (2 ^ 40)} {Nat.log2 (2 ^ 60 + 123)}"
  -- 동등·순서: 표현이 다른 경로로 만들어진 같은 값이 같다고 판정되는가
  IO.println s!"eq: {(2 ^ 60 / 2 ^ 8) == 2 ^ 52} {(2 ^ 54 - 2 ^ 53) == 2 ^ 53} {decide (2 ^ 52 < 2 ^ 54)} {decide (2 ^ 54 ≤ 2 ^ 52)}"
  -- 비트 연산: 큰 값과 작은 값의 혼합
  IO.println s!"bits: {(2 ^ 54 + 12345) &&& 0xffff} {(2 ^ 54) ||| 1} {(2 ^ 54 + 5) ^^^ (2 ^ 54 + 3)}"
  IO.println s!"shift: {(2 ^ 53 - 1) <<< 1} {(1 : Nat) <<< 60} {(2 ^ 60) >>> 40} {(2 ^ 60 + 987654321) >>> 10}"
  -- Int: 음수 경계, T-나눗셈, 유클리드 나눗셈
  IO.println s!"int-neg: {-(2 ^ 53 : Int)} {(0 : Int) - 2 ^ 53} {-(maxSafe : Int)}"
  IO.println s!"int-div: {(-7 : Int) / 2} {(7 : Int) / -2} {(-7 : Int) % 2}"
  IO.println s!"int-ediv: {Int.ediv (-7) 2} {Int.ediv 7 (-2)} {Int.emod (-7) 2} {Int.emod (-7) (-2)}"
  IO.println s!"int-cross: {((2 ^ 53 : Int) - 3) * -1 + 2 ^ 53} {Int.toNat (-5)} {Int.toNat (2 ^ 54)} {(-(2 ^ 53 : Int)).natAbs}"
  -- USize/UInt64: 2^64 랩어라운드와 Nat 변환
  IO.println s!"usize: {(USize.ofNat (2 ^ 64 - 1) + 2).toNat} {(USize.ofNat (2 ^ 63 + 12345)).toNat} {(USize.ofNat 3 * USize.ofNat 5).toNat}"
  IO.println s!"uint64: {(UInt64.ofNat (2 ^ 64 - 1) + 2).toNat} {(UInt64.ofNat (2 ^ 53 + 7)).toNat} {(UInt64.ofNat 42).toNat}"
  -- 멀티바이트 문자열: 한글(3B)·이모지(4B)가 섞인 바이트 오프셋 순회(get/next/prev/extract)
  let s := "가🚀나da"
  IO.println s!"str: {s.length} {s.utf8ByteSize} {s.front} {(s.drop 1).front} {(s.drop 2).front}"
  let lt := decide ("가" < s)
  IO.println s!"str2: {s.take 3} {(s.drop 1).take 2} {s.back} {lt}"
  -- 정렬: 혼합 크기 Nat 비교가 순서를 보존하는가
  IO.println s!"sort: {(natCases.toArray.qsort (· < ·)).toList}"
  -- HashMap: 문자열 키(usize 해시 경로)와 2^53 초과 Nat 키
  let m1 := (List.range 1000).foldl (init := (∅ : Std.HashMap String Nat))
    fun m i => m.insert s!"키{i}" (i * i)
  let m2 := natCases.foldl (init := (∅ : Std.HashMap Nat String))
    fun m n => m.insert n (toString n)
  IO.println s!"hash: {m1.size} {m1["키777"]?} {m1["없음"]?} {m2[2 ^ 100]?} {m2[maxSafe + 1]?}"
