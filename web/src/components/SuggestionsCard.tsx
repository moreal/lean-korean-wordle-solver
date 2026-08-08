import { For } from "solid-js";
import type { Game } from "~/state/game";

export function SuggestionsCard(props: { game: Game }) {
  const g = () => props.game;

  return (
    <section
      class="card"
      id="sugg-card"
      classList={{ busy: g().busy() }}
      aria-busy={g().busy() ? "true" : undefined}
    >
      <h2>3. 추천 <span class="total" id="total">{g().totalText()}</span></h2>
      <p class="hint" id="sugg-hint" hidden={!g().suggHint()}>추천 단어를 누르면 위 추측 단어 칸에 채워지고 자모 타일이 만들어집니다.</p>
      <p class="msg success" id="win-msg" hidden={!g().state.win}>정답을 찾았습니다. 축하합니다!</p>
      <ul class="sugg" id="suggestions">
        <For each={g().suggestions()}>
          {(s) => (
            <li>
              <button type="button" class="sugg-btn" onClick={() => g().pickSuggestion(s.word)}>
                <span class="w">{s.word}</span>
                <span class="j">{s.jamo}</span>
                <span class="sc">{`점수 ${s.score}`}</span>
              </button>
            </li>
          )}
        </For>
      </ul>
      <p
        class={`msg${g().suggMsg()?.error ? " error" : ""}`}
        id="sugg-msg"
        hidden={!g().suggMsg()}
      >{g().suggMsg()?.text ?? ""}</p>
    </section>
  );
}
