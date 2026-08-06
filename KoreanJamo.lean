/-!
# KoreanJamo

한글 음절을 자모(자음·모음) 열로 분해하는 독립 라이브러리.
출력 문자는 호환 자모(U+3131–U+3163)이며, 항상 리터럴 테이블에서만 생성한다.
-/

namespace KoreanJamo

/-- 초성·중성·종성 각각을 자모 열로 펼치는 분해 테이블.
인덱스는 유니코드 음절 분해 공식의 초성 19·중성 21·종성 28 순서를 따른다. -/
structure Tables where
  cho : Array (Array Char)
  jung : Array (Array Char)
  jong : Array (Array Char)
  deriving Repr

/-- 완전 분해: 모든 합성 모음을 기본 모음까지 분해하고(ㅐ→ㅏㅣ, ㅙ→ㅗㅏㅣ, …),
쌍자음은 같은 자음 2개로(ㅉ→ㅈㅈ), 겹받침은 구성 자음으로(ㄺ→ㄹㄱ) 분해한다. -/
def full : Tables where
  cho := #[
    #['ㄱ'], #['ㄱ', 'ㄱ'], #['ㄴ'], #['ㄷ'], #['ㄷ', 'ㄷ'], #['ㄹ'], #['ㅁ'],
    #['ㅂ'], #['ㅂ', 'ㅂ'], #['ㅅ'], #['ㅅ', 'ㅅ'], #['ㅇ'], #['ㅈ'],
    #['ㅈ', 'ㅈ'], #['ㅊ'], #['ㅋ'], #['ㅌ'], #['ㅍ'], #['ㅎ']]
  jung := #[
    #['ㅏ'], #['ㅏ', 'ㅣ'], #['ㅑ'], #['ㅑ', 'ㅣ'], #['ㅓ'], #['ㅓ', 'ㅣ'],
    #['ㅕ'], #['ㅕ', 'ㅣ'], #['ㅗ'], #['ㅗ', 'ㅏ'], #['ㅗ', 'ㅏ', 'ㅣ'],
    #['ㅗ', 'ㅣ'], #['ㅛ'], #['ㅜ'], #['ㅜ', 'ㅓ'], #['ㅜ', 'ㅓ', 'ㅣ'],
    #['ㅜ', 'ㅣ'], #['ㅠ'], #['ㅡ'], #['ㅡ', 'ㅣ'], #['ㅣ']]
  jong := #[
    #[], #['ㄱ'], #['ㄱ', 'ㄱ'], #['ㄱ', 'ㅅ'], #['ㄴ'], #['ㄴ', 'ㅈ'],
    #['ㄴ', 'ㅎ'], #['ㄷ'], #['ㄹ'], #['ㄹ', 'ㄱ'], #['ㄹ', 'ㅁ'],
    #['ㄹ', 'ㅂ'], #['ㄹ', 'ㅅ'], #['ㄹ', 'ㅌ'], #['ㄹ', 'ㅍ'], #['ㄹ', 'ㅎ'],
    #['ㅁ'], #['ㅂ'], #['ㅂ', 'ㅅ'], #['ㅅ'], #['ㅅ', 'ㅅ'], #['ㅇ'], #['ㅈ'],
    #['ㅊ'], #['ㅋ'], #['ㅌ'], #['ㅍ'], #['ㅎ']]

/-- 꼬들(두벌식 자판 낱자) 방식: ㅐㅔㅒㅖ는 한 낱자로 유지하고
ㅘㅙㅚㅝㅞㅟㅢ만 분해한다(ㅙ→ㅗㅐ, ㅞ→ㅜㅔ). 자음 분해는 `full`과 같다. -/
def kordle : Tables := { full with
  jung := #[
    #['ㅏ'], #['ㅐ'], #['ㅑ'], #['ㅒ'], #['ㅓ'], #['ㅔ'], #['ㅕ'], #['ㅖ'],
    #['ㅗ'], #['ㅗ', 'ㅏ'], #['ㅗ', 'ㅐ'], #['ㅗ', 'ㅣ'], #['ㅛ'], #['ㅜ'],
    #['ㅜ', 'ㅓ'], #['ㅜ', 'ㅔ'], #['ㅜ', 'ㅣ'], #['ㅠ'], #['ㅡ'],
    #['ㅡ', 'ㅣ'], #['ㅣ']] }

/-- 한글 음절 한 글자를 자모 열로 분해. 음절(가–힣)이 아니면 `none`.
범위 검사를 먼저 하므로 Nat 뺄셈 절단 문제가 없다. -/
def decomposeChar (t : Tables) (c : Char) : Option (Array Char) :=
  let n := c.toNat
  if 0xAC00 ≤ n && n ≤ 0xD7A3 then
    let code := n - 0xAC00
    some (t.cho[code / 588]! ++ t.jung[(code % 588) / 28]! ++ t.jong[code % 28]!)
  else
    none

/-- 한 음절의 자모를 **소유한 누적 배열에 직접** 이어 붙인다. 음절이 아니면 `none`.
`decomposeChar`는 `cho[i] ++ jung[j]`에서 좌변이 persistent 테이블 행이라 매 글자
복사·중간 배열·Option 셀을 만든다. 여기서는 좌변이 항상 전용(rc = 1) 누적 배열이라
세 `++` 모두 제자리 push가 되어 글자당 힙 할당이 0이 된다 (사전 로드가 단어 수십만 개를
지나는 경로 — JS 백엔드에서는 GC 부담, 네이티브에서는 malloc 부담이 같이 줄어든다). -/
@[inline] def decomposeCharInto (t : Tables) (acc : Array Char) (c : Char) :
    Option (Array Char) :=
  let n := c.toNat
  if 0xAC00 ≤ n && n ≤ 0xD7A3 then
    let code := n - 0xAC00
    some (((acc ++ t.cho[code / 588]!) ++ t.jung[(code % 588) / 28]!) ++ t.jong[code % 28]!)
  else
    none

/-- 단어 전체를 자모 열로 분해. 모든 문자가 한글 음절일 때만 `some`.
`toList` 없이 문자열을 직접 순회하고(글자당 cons 셀 제거), 결과는 누적 배열 하나다.
`acc.bind`의 `some` 셀은 전용이라 reset/reuse가 제자리 재사용한다. -/
def decompose (t : Tables) (w : String) : Option (Array Char) :=
  w.foldl (init := some (Array.mkEmpty (w.utf8ByteSize * 2 / 3))) fun acc c =>
    acc.bind fun a => decomposeCharInto t a c

/-- 자모 열을 표시용 문자열로 합친다 ("ㅁㅜㅅㅏㅇ"). -/
def jamoStr (js : Array Char) : String :=
  String.ofList js.toList

end KoreanJamo
