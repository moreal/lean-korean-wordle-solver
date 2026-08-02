/-! EmitJS 차등 테스트 3: 한글 문자열 — UTF-8 바이트 의미론 회귀 (EMIT_JS_PLAN.md §6-2)
take/drop/splitOn/utf8ByteSize는 내부적으로 바이트 오프셋 extern 위에서 동작한다. -/

def hexOf (n : Nat) : String := String.ofList (Nat.toDigits 16 n)

def main : IO Unit := do
  let s := "안녕, 세계! 한글 자모 분해"
  IO.println s
  IO.println (toString s.length)
  IO.println (toString s.utf8ByteSize)
  IO.println (s ++ " — 붙임")
  for c in s.toList do
    IO.print (hexOf c.toNat)
    IO.print " "
  IO.println ""
  IO.println ("가나다라".take 2)
  IO.println ("가나다라".drop 3)
  IO.println (toString ("한글" == "한글"))
  IO.println (toString (decide ("가" < "나")))
  IO.println (toString ("무상과 비상".splitOn " "))
  IO.println (String.ofList ("빵".toList))
  IO.println (toString ("동해물과 백두산이".toList.map Char.toNat |>.foldl (· + ·) 0))
