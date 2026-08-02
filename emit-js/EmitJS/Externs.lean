import Lean

/-!
# EmitJS.Externs — extern 해석 오버라이드 테이블

extern 해석 우선순위 (EMIT_JS_PLAN.md §4.7):
1. 이 테이블 (Lean 이름 → runtime.js 심볼) — inline C 패턴 등 표준 엔트리로 풀리지 않는 것
2. `@[extern "c_symbol"]` 표준 엔트리 → 같은 이름의 runtime.js 심볼
3. 실패 → 매니페스트 기록 + 호출 지점에 `RT.__missing(...)` 방출

커버리지는 수요 주도: 방출 시 매니페스트에 찍히는 것부터 채운다.
-/

namespace EmitJS.Externs
open Lean

/-- inline C 패턴이거나 이름이 불규칙한 extern들의 JS 심볼 매핑 -/
def jsOverride (n : Name) : Option String :=
  -- 필요해질 때마다 매니페스트를 보고 추가한다.
  match n with
  | _ => none

end EmitJS.Externs
