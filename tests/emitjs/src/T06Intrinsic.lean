/-! EmitJS 차등 테스트 6: fdecl 인트린식 (Externs.fdeclOverride)

IR 본문 대신 runtime.js 구현으로 갈아끼운 함수들은 결과뿐 아니라 **소유권 규약**까지
원본과 같아야 한다. 여기서는 원본을 계속 살려두고 뒤에서 다시 읽어(순수성 확인),
공유/비공유 두 경로가 모두 지나가게 만든다. -/

def dump (label : String) (s : String) : IO Unit :=
  IO.println s!"{label}: {s.length} {s.utf8ByteSize} [{s}]"

def main : IO Unit := do
  -- ── String.Slice.trimAscii: 공백은 ' ' '\t' '\r' '\n' 넷
  let cases : List String :=
    ["  가나  ", "\t\t한글\r\n", "공백없음", "", "   ", " \t\r\n ",
     "왼쪽만  ", "  오른쪽만", "안 쪽 공백 은 유지", " a ", "\n"]
  for s in cases do
    dump "trim" s.trimAscii.toString
  -- 같은 Slice를 두 번 쓰면 공유 상태(rc > 1) 경로로 들어간다
  let sl := "  겹쳐쓰기  ".toSlice
  IO.println s!"shared: [{sl.trimAscii.toString}] [{sl.trimAscii.toString}] [{sl.toString}]"
  -- 이미 잘린 것을 또 자르기 (멱등)
  IO.println s!"idem: [{"  중복  ".trimAscii.trimAscii.toString}]"

  -- ── Array.append: 길이 조합 + 공유/비공유 + 원소가 힙 객체인 경우
  let a : Array Nat := #[1, 2, 3]
  let b : Array Nat := #[4, 5]
  IO.println (toString (a ++ b))
  IO.println (toString (a ++ (#[] : Array Nat)))
  IO.println (toString ((#[] : Array Nat) ++ b))
  IO.println (toString ((#[] : Array Nat) ++ (#[] : Array Nat)))
  IO.println (toString (a ++ a))              -- 같은 배열을 양쪽에
  IO.println (toString (a ++ b ++ a ++ b))
  IO.println (toString a)                     -- a가 온전한지 (순수성)
  IO.println (toString b)
  -- 원소가 힙 객체면 원소 RC까지 맞아야 한다
  let s1 : Array String := #["가", "나"]
  let s2 : Array String := #["다"]
  let joined := s1 ++ s2
  IO.println (toString joined)
  IO.println (toString (joined ++ s1))
  IO.println (toString s1)                    -- 원본 원소가 살아 있는지
  IO.println (String.join s2.toList)
  -- 비공유 누적 체인 (제자리 경로)
  let mut acc : Array Nat := #[]
  for i in [0:5] do
    acc := acc ++ #[i, i * 10]
  IO.println (toString acc)
  IO.println (toString (acc.foldl (· + ·) 0))
