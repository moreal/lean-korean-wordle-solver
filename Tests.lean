import KoreanWordle

/-!
`lake test`의 testDriver 라이브러리. `#guard`는 컴파일 타임에 평가되므로
이 파일이 빌드되면 모든 검증이 통과한 것이다. 실패한 케이스는 해당 `#guard`
줄에 컴파일 에러로 표시된다.

새 케이스는 맨 아래 「사용자 테스트 케이스 추가란」에 한 줄씩 추가하면 된다.
-/

open KoreanWordle
open KoreanJamo (full kordle decompose jamoStr)

/-! ## 테스트 도우미 -/

/-- 단어를 분해해 자모 문자열로 돌려준다 ("까치" → "ㄱㄱㅏㅊㅣ"). 분해 불가면 `none`. -/
private def decomposeStr (t : KoreanJamo.Tables) (w : String) : Option String :=
  (decompose t w).map jamoStr

/-- 추측·정답 단어를 분해해 판정 패턴 문자열("sbo…")로 돌려준다.
두 단어의 자모 수가 다르면(실전에서는 같은 N끼리만 판정) `none`. -/
private def judge (t : KoreanJamo.Tables) (guess answer : String) : Option String :=
  match decompose t guess, decompose t answer with
  | some g, some a =>
    if g.size == a.size then
      some (String.ofList ((compute g a).toList.map Mark.toChar))
    else
      none
  | _, _ => none

/-! ## 테이블 불변식 -/

#guard full.cho.size == 19
#guard full.jung.size == 21
#guard full.jong.size == 28
#guard kordle.cho.size == 19
#guard kordle.jung.size == 21
#guard kordle.jong.size == 28

/-! ## 분해: 완전 분해(기본) 규칙 고정 -/

#guard decompose full "무상" == some #['ㅁ', 'ㅜ', 'ㅅ', 'ㅏ', 'ㅇ']
#guard decompose full "비상" == some #['ㅂ', 'ㅣ', 'ㅅ', 'ㅏ', 'ㅇ']
#guard decomposeStr full "개" == some "ㄱㅏㅣ"
#guard decomposeStr full "왜곡" == some "ㅇㅗㅏㅣㄱㅗㄱ"
#guard decomposeStr full "의사" == some "ㅇㅡㅣㅅㅏ"
#guard decomposeStr full "abc" == none
#guard decomposeStr full "한a" == none
#guard decomposeStr full "무-상" == none

-- 꼬들 방식과의 차이: ㅐ를 한 낱자로 유지
#guard decomposeStr kordle "개" == some "ㄱㅐ"
#guard decomposeStr kordle "왜곡" == some "ㅇㅗㅐㄱㅗㄱ"

/-! ## 분해: 쌍자음·쌍받침·겹받침 — 같은 자모가 여러 번 나올 수 있다 -/

#guard decomposeStr full "까치" == some "ㄱㄱㅏㅊㅣ"
#guard decomposeStr full "짜장" == some "ㅈㅈㅏㅈㅏㅇ"
#guard decomposeStr full "빵" == some "ㅂㅂㅏㅇ"
-- 쌍받침 ㄲ·ㅆ
#guard decomposeStr full "밖" == some "ㅂㅏㄱㄱ"
#guard decomposeStr full "갔다" == some "ㄱㅏㅅㅅㄷㅏ"
-- 겹받침 ㄺ·ㄵ·ㅄ
#guard decomposeStr full "닭" == some "ㄷㅏㄹㄱ"
#guard decomposeStr full "앉다" == some "ㅇㅏㄴㅈㄷㅏ"
#guard decomposeStr full "없다" == some "ㅇㅓㅂㅅㄷㅏ"
-- 한 단어에 쌍자음 2회
#guard decomposeStr full "딸꾹" == some "ㄷㄷㅏㄹㄱㄱㅜㄱ"
-- 꼬들 방식도 자음 분해 규칙은 동일
#guard decomposeStr kordle "까치" == some "ㄱㄱㅏㅊㅣ"
#guard decomposeStr kordle "밖" == some "ㅂㅏㄱㄱ"

/-! ## 판정 (Wordle식 개수 카운팅 의미론) -/

-- 정답 무상, 추측 비상 → oosss (사용자 명세의 예시)
#guard judge full "비상" "무상" == some "oosss"
-- 전부 포함이지만 자리가 다 다르면 전부 ball
#guard compute #['ㅅ', 'ㅏ', 'ㅇ', 'ㅁ', 'ㅜ'] #['ㅁ', 'ㅜ', 'ㅅ', 'ㅏ', 'ㅇ']
    == #[.ball, .ball, .ball, .ball, .ball]
-- 중복 자모: 정답에 ㅅ·ㅏ가 2개씩이라 strike가 하나씩 소모해도 ball이 남는다
#guard compute #['ㅅ', 'ㅏ', 'ㅇ', 'ㅅ', 'ㅏ'] #['ㅅ', 'ㅏ', 'ㅅ', 'ㅏ', 'ㅇ']
    == #[.strike, .strike, .ball, .ball, .ball]
-- 정답의 ㄱ 1개가 strike로 소모되면 두 번째 ㄱ은 out
#guard compute #['ㄱ', 'ㄱ'] #['ㄱ', 'ㄴ'] == #[.strike, .out]

/-! ## 판정: 쌍자음·중복 자모

쌍자음은 같은 자모 2개로 분해되므로 추측·정답 어느 쪽에든 같은 자음·모음이
여러 번 나올 수 있다. 개수 카운팅 의미론에서는 정답의 각 자모가 strike 우선으로
한 번씩만 소모되고, 초과분은 out이 된다. -/

-- 쌍자음끼리: 위치가 맞으면 그대로 strike
#guard judge full "빵" "뽕" == some "ssos"
-- 추측의 쌍자음(ㅅㅅ) vs 정답의 홑자음(ㅅ 1개): 첫 ㅅ이 strike로 소모하므로
-- 두 번째 ㅅ은 out.
#guard judge full "쌀" "삶" == some "sobb"
-- 반대 방향: 홑자음 추측 vs 쌍자음 정답
#guard judge full "삶" "쌀" == some "sbbo"
-- 쌍받침 vs 쌍받침 (밖=ㅂㅏㄱㄱ, 볶=ㅂㅗㄱㄱ)
#guard judge full "밖" "볶" == some "soss"
-- 모음도 여러 번 나올 수 있다 (ㅏ 2회)
#guard judge full "가자" "자가" == some "bsbs"
#guard judge full "갔다" "앉다" == some "osooss"
-- 같은 자모 3회: 정답의 ㅏ 2개가 모두 strike로 소모되어 가운데 ㅏ는 out
#guard compute #['ㅏ', 'ㅏ', 'ㅏ'] #['ㅏ', 'ㅂ', 'ㅏ'] == #[.strike, .out, .strike]
-- judge는 자모 수가 다른 두 단어를 거부한다 (쌀=4자모, 무상=5자모)
#guard (judge full "쌀" "무상").isNone

/-! ## 패턴 파싱 -/

#guard parsePattern "oosss" == some #[.out, .out, .strike, .strike, .strike]
#guard parsePattern "OBS" == some #[.out, .ball, .strike]
#guard (parsePattern "oosx").isNone

/-! ## 필터·랭킹 종단 검증 (#guard는 elaborator에서 돌므로 사전은 소형 유지) -/

-- 점수 계산용 uniq: 중복 자모는 1개로 접힌다 (쌍자음 단어도 안전)
#guard distinct #['ㄱ', 'ㄱ', 'ㅏ'] == #['ㄱ', 'ㅏ']
#guard (Entry.ofWord? full "빵").map (·.uniq) == some #['ㅂ', 'ㅏ', 'ㅇ']

private def tinyDict : Array Entry :=
  parseDict full #["무상", "무장", "사상", "비상", "고상", "수박"]

#guard tinyDict.size == 6
#guard tinyDict.all (·.jamo.size == 5)

/-- (비상, oosss) 피드백 이후 생존 후보 -/
private def afterFirst : Array Entry :=
  tinyDict.filter fun e =>
    consistentWith #[(#['ㅂ', 'ㅣ', 'ㅅ', 'ㅏ', 'ㅇ'],
                      #[.out, .out, .strike, .strike, .strike])] e.jamo

-- ㅅㅏㅇ으로 끝나고 ㅂ·ㅣ가 없는 단어만 생존 (무장·비상·수박 탈락)
#guard afterFirst.map (·.word) == #["무상", "사상", "고상"]

-- 랭킹: 무상·고상 동점(서로 다른 자모 5개), 사상은 3개 → 동점은 단어 오름차순
#guard (suggest 2 afterFirst).map (·.1.word) == #["고상", "무상"]
-- k가 후보 수보다 크면 전부 반환
#guard (suggest 10 afterFirst).size == 3

/-- 쌍자음·쌍받침이 섞인 4자모 사전 (중복 자모 종단 검증용) -/
private def dupDict : Array Entry :=
  parseDict full #["빵", "뽕", "쌀", "삶", "볶", "밖"]

#guard dupDict.size == 6
#guard dupDict.all (·.jamo.size == 4)

-- 정답이 삶일 때 (쌀=ㅅㅅㅏㄹ, sobb) 이후 삶만 생존
#guard (dupDict.filter fun e =>
    consistentWith #[(#['ㅅ', 'ㅅ', 'ㅏ', 'ㄹ'],
                      #[.strike, .out, .ball, .ball])] e.jamo
  ).map (·.word) == #["삶"]

-- 정답이 볶일 때 (밖=ㅂㅏㄱㄱ, soss) 이후 볶만 생존 (같은 쌍받침의 뽕·빵 탈락)
#guard (dupDict.filter fun e =>
    consistentWith #[(#['ㅂ', 'ㅏ', 'ㄱ', 'ㄱ'],
                      #[.strike, .out, .strike, .strike])] e.jamo
  ).map (·.word) == #["볶"]

/-! ## Web API (순수 JSON 핸들러) -/

section ApiTests
open Lean (Json toJson)

private def wordJson (w : String) : Json :=
  Json.mkObj [("word", Json.str w)]

private def apiReq (n k : Nat) (hist : List (String × String)) : Json :=
  Json.mkObj [("n", toJson n), ("k", toJson k),
    ("history", Json.arr (hist.toArray.map fun (w, p) =>
      Json.mkObj [("word", Json.str w), ("pattern", Json.str p)]))]

private def strField (j : Json) (key : String) : Option String :=
  ((j.getObjVal? key).bind (·.getStr?)).toOption

private def natField (j : Json) (key : String) : Option Nat :=
  ((j.getObjVal? key).bind (·.getNat?)).toOption

/-- 응답의 suggestions에서 단어만 순서대로 뽑는다. -/
private def suggWords (j : Json) : Option (Array String) := do
  let arr ← ((j.getObjVal? "suggestions").bind (·.getArr?)).toOption
  arr.mapM (strField · "word")

-- decompose: 쌍받침 포함 분해와 오류 응답
#guard strField (Api.handleDecompose full (wordJson "밖")) "jamo" == some "ㅂㅏㄱㄱ"
#guard natField (Api.handleDecompose full (wordJson "밖")) "size" == some 4
#guard (strField (Api.handleDecompose full (wordJson "abc")) "error").isSome

-- suggest: (비상, oosss) 이후 tinyDict에서 후보 3개, 랭킹 순서는 CLI와 동일
#guard natField (Api.handleSuggest full tinyDict (apiReq 5 5 [("비상", "oosss")])) "total"
    == some 3
#guard suggWords (Api.handleSuggest full tinyDict (apiReq 5 5 [("비상", "oosss")]))
    == some #["고상", "무상", "사상"]

-- suggest: 쌍받침 사전(dupDict)에서 (밖, soss) 이후 볶만 생존
#guard suggWords (Api.handleSuggest full dupDict (apiReq 4 5 [("밖", "soss")]))
    == some #["볶"]

#guard Api.handleSuggest full tinyDict (Json.mkObj [("n", toJson 5), ("k", toJson 5),
      ("history", Json.arr #[Json.mkObj [("jamo", Json.str "ㅂㅣㅅㅏㅇ"), ("pattern", Json.str "oosss")]])])
    == Api.handleSuggest full tinyDict (apiReq 5 5 [("비상", "oosss")])

#guard strField (Api.handleFindWord tinyDict (Json.mkObj [("jamo", Json.str "ㅁㅜㅅㅏㅇ")])) "word"
    == some "무상"
#guard (Api.handleFindWord tinyDict (Json.mkObj [("jamo", Json.str "ㅁㅠㅅㅏㅇ")])).compress
    == "{\"word\":null}"

-- 오류: 자모 수 불일치, 잘못된 패턴, 필수 필드 누락
#guard (strField (Api.handleSuggest full tinyDict (apiReq 5 5 [("개", "oosss")])) "error").isSome
#guard (strField (Api.handleSuggest full tinyDict (apiReq 5 5 [("비상", "ooxss")])) "error").isSome
#guard (strField (Api.handleSuggest full tinyDict (Json.mkObj [])) "error").isSome

end ApiTests

/-! ## 사용자 테스트 케이스 추가란

아래 도우미로 한 줄에 케이스 하나를 추가할 수 있다. `lake test`가 성공하면
통과이고, 실패한 케이스는 그 `#guard` 줄에 컴파일 에러가 표시된다.

* 분해 검증: `#guard decomposeStr full "단어" == some "기대자모열"`
  — 꼬들 방식은 `full` 대신 `kordle`, 분해 불가 단어는 `== none`
* 판정 검증: `#guard judge full "추측단어" "정답단어" == some "sbo패턴"`
  — 패턴은 s(strike)·b(ball)·o(out), 자모 수가 다른 두 단어는 `== none`
* 자모 열을 직접 다루려면 `compute`·`parsePattern`·`consistentWith`를
  위 섹션들의 예시처럼 사용하면 된다.
-/

#guard decomposeStr full "떡볶이" == some "ㄷㄷㅓㄱㅂㅗㄱㄱㅇㅣ"
#guard judge full "짜장" "짜증" == some "ssssos"
-- 여기부터 자유롭게 추가하세요.

-- 회귀: strike로 소모된 자모(ㅇ·ㅕ)의 다른 자리는 out (정답 열흘, 추측 영멸)
#guard judge full "영멸" "열흘" == some "ssooos"
-- 회귀: 실제 게임 기록 4개를 정답 열흘이 전부 재현 → 후보로 생존
#guard judge full "아버지" "열흘" == some "sooooo"
#guard judge full "온돌" "열흘" == some "soooos"
#guard judge full "역술" "열흘" == some "ssooos"
