import { Index } from "solid-js";
import { CYCLE, MARK_CAPTION, MARK_LABEL } from "~/lib/types";
import type { Game } from "~/state/game";

function tileLabel(ch: string, mark: keyof typeof CYCLE, pre: boolean): string {
  return `자모 ${ch}, 판정 ${MARK_LABEL[mark]}${pre ? " (기록에서 자동 채움)" : ""}. 누르면 ${MARK_LABEL[CYCLE[mark]]}(으)로 바뀝니다`;
}

export function GuessCard(props: { game: Game }) {
  const g = () => props.game;
  const isEditing = () => g().state.editedRow !== null;

  return (
    <section class="card" id="guess-card" hidden={g().state.win && !isEditing()}>
      <h2>{isEditing() ? `기록 ${g().state.editedRow! + 1}번째 줄 고치기` : "2. 추측 입력"}</h2>
      <p class="hint" id="word-hint">게임에 <b>실제로 입력한 단어</b>를 적거나 아래 추천에서 고르세요.
        게임이 돌려준 색을 옮기면 후보가 좁혀집니다.</p>
      <form
        class="row"
        onSubmit={(e) => {
          e.preventDefault();
          void g().decomposeWord();
        }}
      >
        <label for="word">추측 단어</label>
        <input
          type="text"
          id="word"
          placeholder="예: 비상"
          autocomplete="off"
          autocapitalize="off"
          enterkeyhint="done"
          spellcheck={false}
          lang="ko"
          aria-describedby="word-hint"
          value={g().wordInput()}
          onInput={(e) => g().onWordInput(e.currentTarget.value)}
          ref={(el) => g().registerWordInput(el)}
        />
        <button type="submit" id="decompose" disabled={g().busy()}>자모 분해</button>
      </form>
      <p class="msg error" id="guess-msg" role="alert" hidden={!g().guessMsg()}>{g().guessMsg() ?? ""}</p>
      <div id="pattern-area" class="stack" hidden={!g().patternVisible()}>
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
        <p class="hint">타일을 누르면 <b>회색</b>(없음) → <b>노랑</b>(다른 자리에 있음) → <b>초록</b>(자리까지 일치)
          순으로 바뀝니다. 게임에서 받은 색을 그대로 옮기세요.</p>
        <p class="hint" id="prefill-hint" hidden={!g().prefillHintVisible()}>테두리가 있는 초록 타일은 이전 기록에서 이미 확정된 자리라
          자동으로 채웠습니다. 실제 결과와 다르면 눌러서 바꾸세요.</p>
      </div>
      <div class="row" hidden={!g().patternVisible() && !isEditing()}>
        <button type="button" id="commit" hidden={!g().patternVisible()} disabled={g().busy()} onClick={() => void g().commit()}>{isEditing() ? "고친 내용 저장" : "기록에 추가"}</button>
        <button type="button" class="minor" hidden={!isEditing()} onClick={() => g().cancelEdit()}>고치기 취소</button>
      </div>
    </section>
  );
}
