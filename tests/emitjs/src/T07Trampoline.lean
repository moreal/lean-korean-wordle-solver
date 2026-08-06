/-! 상호 꼬리 호출 회귀 테스트 (EMIT_JS_PLAN.md §4.6).

자기 꼬리 재귀는 방출기가 루프로 흡수하지만, 상호 꼬리 재귀는 JS 스택을 소모한다.
`--trampoline` 모드가 이 파일의 깊이를 견뎌야 한다 — 없으면 Node에서
"Maximum call stack size exceeded"로 죽는다.

`emitjs-difftest.sh`는 `.tramp-only` 마커 때문에 이 테스트를 트램폴린 모드로만 방출한다. -/

-- 2-사이클: 짝/홀 상호 재귀.
mutual
  partial def isEven (n : Nat) : Bool := if n == 0 then true else isOdd (n - 1)
  partial def isOdd (n : Nat) : Bool := if n == 0 then false else isEven (n - 1)
end

-- 3-사이클 + 누산기: 바운스가 인자를 제대로 실어 나르는지 (슬롯 재사용 검증).
mutual
  partial def stepA (n acc : Nat) : Nat := if n == 0 then acc else stepB (n - 1) (acc + 1)
  partial def stepB (n acc : Nat) : Nat := if n == 0 then acc else stepC (n - 1) (acc + 2)
  partial def stepC (n acc : Nat) : Nat := if n == 0 then acc else stepA (n - 1) (acc + 3)
end

-- 사이클 안에서 비-꼬리 호출이 섞인 경우: 바운스 표식이 밖으로 새면 값이 깨진다.
-- (`pongSum`은 꼬리가 아닌 자리에서 `sumTo`/`pingSum`을 부른다.)
mutual
  partial def pingSum (n : Nat) : Nat := if n == 0 then 0 else pongSum (n - 1)
  partial def pongSum (n : Nat) : Nat := if n % 999 == 0 then sumTo (n / 99) + pingSum (n - 1)
                                          else pingSum (n - 1)
  partial def sumTo (n : Nat) : Nat := if n == 0 then 0 else n + sumTo (n - 1)
end

-- 힙 객체를 빌려주는 상호 꼬리 호출: 인자가 rc === 1인 새 리스트라, 호출 뒤 dec를
-- 앞으로 끌어올릴 때 "해제만 체인 끝으로 미루는" 경로(`__tcd`)를 타게 된다.
mutual
  partial def readA (n : Nat) (xs : List Nat) : Nat :=
    if n == 0 then xs.length else readB (n - 1) (List.replicate 3 n)
  partial def readB (n : Nat) (xs : List Nat) : Nat :=
    if n == 0 then xs.length * 10 else readA (n - 1) (List.replicate 4 n)
end

-- 조인 포인트(디스패치 루프)를 가진 함수의 바운스: `while (true) switch (__b)` 안에서
-- `return __TC`가 나가도 루프가 옳게 끝나야 한다.
mutual
  partial def jpA (n acc : Nat) : Nat :=
    if n == 0 then acc
    else
      let k := if n % 3 == 0 then acc + 1 else if n % 5 == 0 then acc + 2 else acc + 3
      if k % 7 == 0 then jpB (n - 1) (k + 1) else jpB (n - 1) k
  partial def jpB (n acc : Nat) : Nat :=
    if n == 0 then acc + 1
    else
      let k := if n % 4 == 0 then acc + 1 else if n % 6 == 0 then acc + 2 else acc + 3
      if k % 8 == 0 then jpA (n - 1) (k + 1) else jpA (n - 1) k
end

/-- 클로저(pap)로 넘긴 상호 재귀 함수도 트램폴린을 거쳐야 한다. -/
def applyTwice (f : Nat → Bool) (a b : Nat) : String :=
  s!"{f a} {f b}"

def main : IO Unit := do
  -- 자기 꼬리 재귀 루프로는 안 되는 깊이 (JS 기본 스택은 만 단위 프레임에서 넘친다)
  IO.println s!"isEven 300000 = {isEven 300000}"
  IO.println s!"isOdd 300001 = {isOdd 300001}"
  IO.println s!"stepA 300000 0 = {stepA 300000 0}"
  IO.println s!"stepB 299999 7 = {stepB 299999 7}"
  IO.println s!"pingSum 20000 = {pingSum 20000}"
  IO.println s!"readA 50000 [] = {readA 50000 []}"
  IO.println s!"jpA 200000 0 = {jpA 200000 0}"
  IO.println s!"closure = {applyTwice isEven 100000 100001}"
