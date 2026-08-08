import { Index } from "solid-js";
import { CYCLE, MARK_LABEL } from "~/lib/types";
import type { Game } from "~/state/game";

function tileLabel(ch: string, mark: keyof typeof CYCLE, pre: boolean): string {
  return `자모 ${ch}, 판정 ${MARK_LABEL[mark]}${pre ? " (기록에서 자동 채움)" : ""}. 누르면 ${MARK_LABEL[CYCLE[mark]]}(으)로 바뀝니다`;
}

export function GuessCard(props: { game: Game }) {
  const g = () => props.game;

  return (
    <section class="card">
      <h2>2. 추측 입력</h2>
      <p class="hint" id="word-hint">지금 하고 있는 게임에 <b>실제로 입력해 본 단어</b>를 적으세요.
        이 도구가 대신 정답을 맞히는 게 아니라, 게임이 돌려준 색을 알려 주면 다음 후보를 좁혀 줍니다.
        아래 추천 목록에서 골라 눌러도 자동으로 채워집니다.</p>
      <div class="row">
        <label for="word">추측 단어</label>
        <input
          type="text"
          id="word"
          placeholder="예: 비상"
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          lang="ko"
          aria-describedby="word-hint"
          value={g().wordInput()}
          onInput={(e) => g().onWordInput(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void g().decomposeWord(); }}
          ref={(el) => g().registerWordInput(el)}
        />
        <button id="decompose" disabled={g().busy()} onClick={() => void g().decomposeWord()}>자모 분해</button>
      </div>
      <div id="pattern-area" class="stack" hidden={!g().patternVisible()}>
        <div class="tiles" id="pattern-tiles">
          <Index each={[...g().state.jamo]}>
            {(ch, i) => (
              <button
                type="button"
                class={`tile ${g().state.marks[i]}${g().state.prefilled[i] ? " pre" : ""}`}
                aria-label={tileLabel(ch(), g().state.marks[i], g().state.prefilled[i])}
                onClick={() => g().cycleMark(i)}
              >{ch()}</button>
            )}
          </Index>
        </div>
        <p class="hint">타일을 누르면 <b>회색 o</b>(미포함) → <b>노랑 b</b>(포함, 다른 자리) → <b>초록 s</b>(자리 일치)
          순으로 바뀝니다. 게임에서 받은 색을 그대로 옮기세요.</p>
        <p class="hint" id="prefill-hint" hidden={!g().prefillHintVisible()}>테두리가 있는 초록 타일은 이전 기록에서 이미 확정된 자리라
          자동으로 채웠습니다. 실제 결과와 다르면 눌러서 바꾸세요.</p>
        <button id="commit" disabled={g().busy()} onClick={() => void g().commit()}>기록에 추가</button>
      </div>
      <p class="msg error" id="guess-msg" hidden={!g().guessMsg()}>{g().guessMsg() ?? ""}</p>
    </section>
  );
}
