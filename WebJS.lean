import KoreanWordle
import KoreanWordle.Api

/-!
EmitJS 브라우저 데모용 JS 경계 래퍼 (EMIT_JS_PLAN.md 최종 데모 목표).

전부 순수 함수이고 경계 타입은 String(JSON)과 불투명 값(`Array Entry`)뿐이다.
JS 쪽은 `wjsLoadDict`가 돌려준 사전 값을 그대로 들고 있다가 `wjsSuggest`에 되넘긴다.
-/

open KoreanWordle KoreanWordle.Api
open Lean (Json)

def wjsTables : KoreanJamo.Tables := KoreanJamo.full

/-- 사전 텍스트(줄바꿈 구분) → 사전. JS에서는 불투명 값으로만 다룬다. -/
def wjsLoadDict (text : String) : Array Entry :=
  parseDict wjsTables (text.splitOn "\n").toArray

def wjsDictSize (dict : Array Entry) : Nat := dict.size

private def parseReq (req : String) : Json :=
  match Json.parse req with
  | .ok j => j
  | .error _ => Json.mkObj []   -- 필드 누락 오류로 이어져 handle* 쪽 오류 응답이 된다

/-- `{"word": …}` → 분해 결과 JSON (Api.handleDecompose 참조) -/
def wjsDecompose (req : String) : String :=
  (handleDecompose wjsTables (parseReq req)).compress

/-- `{"jamo": …}` → 사전에서 찾은 단어 JSON (Api.handleFindWord 참조) -/
def wjsFindWord (dict : Array Entry) (req : String) : String :=
  (handleFindWord dict (parseReq req)).compress

/-- `{"n", "k", "history"}` → 추천 JSON (Api.handleSuggest 참조) -/
def wjsSuggest (dict : Array Entry) (req : String) : String :=
  (handleSuggest wjsTables dict (parseReq req)).compress
