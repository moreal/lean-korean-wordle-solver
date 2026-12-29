import { Index, Show } from "solid-js";
import { CYCLE, MARK_CAPTION, MARK_LABEL } from "~/lib/types";
import type { Game } from "~/state/game";

function tileLabel(ch: string, mark: keyof typeof CYCLE, pre: boolean): string {
  return `자모 ${ch}, 판정 ${MARK_LABEL[mark]}${pre ? " (기록에서 자동 채움)" : ""}. 누르면 ${MARK_LABEL[CYCLE[mark]]}(으)로 바뀝니다`;
}

export function MarkCard(props: { game: Game }) {
  const g = () => props.game;
  const isEditing = () => g().state.editedRow !== null;

  return (
    <section class="card" id="mark-card">
      <h2 tabindex="-1">‘{g().state.word}’의 색 {isEditing() ? "고치기" : "옮기기"}</h2>
      <p class="hint">게임에서 받은 색이 될 때까지 타일을 누르세요.{" "}
        <b>회색</b>(없음) → <b>노랑</b>(다른 자리에 있음) → <b>초록</b>(자리까지 일치) 순으로 바뀝니다.</p>
      <div class="tiles captioned" id="pattern-tiles">
        <Index each={[...g().state.jamo]}>
          {(ch, i) => (
            <button
              type="button"
              class={`tile ${g().state.marks[i]}${g().state.prefilled[i] ? " pre" : ""}`}
              data-caption={MARK_CAPTION[g().state.marks[i]]}
              aria-label={tileLabel(ch(), g().state.marks[i], g().state.prefilled[i])}
              onClick={() => g().cycleMark(i)}
            >{ch()}</button>
          )}
        </Index>
      </div>
      <p class="hint" id="prefill-hint" hidden={!g().prefillHintVisible()}>테두리가 있는 초록 타일은 이전 기록에서 이미 확정된 자리라
        자동으로 채웠습니다. 실제 결과와 다르면 눌러서 바꾸세요.</p>
      <div class="row">
        <button type="button" class="minor" id="back" onClick={() => g().returnToWord()}>이전</button>
        <button type="button" id="commit" class="push-end" disabled={g().busy()} onClick={() => void g().commit()}>{isEditing() ? "고친 내용 저장" : "기록에 추가"}</button>
      </div>
      <Show when={isEditing()}>
        <div class="row edit-actions">
          <button type="button" class="minor" onClick={() => void g().deleteHistory(g().state.editedRow!)}>이 줄 삭제</button>
          <button type="button" class="minor" onClick={() => g().cancelEdit()}>고치기 취소</button>
        </div>
      </Show>
    </section>
  );
}
