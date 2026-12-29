import { For, Show } from "solid-js";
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
      <h2>{g().state.win ? "정답" : "3. 추천"} <span class="total" id="total">{g().totalText()}</span></h2>
      <p class="msg error" id="doubt-msg" role="status" hidden={!g().hasDoubtfulTile()}>확실히 읽지 못한 타일이 있어 추천이 틀릴 수 있습니다.
        기록에서 물음표가 붙은 타일을 눌러 확인하세요.</p>
      <Show when={g().winningEntry()}>
        {(entry) => (
          <div class="win stack">
            <p class="msg success" id="win-msg" role="status">‘{entry().word ?? entry().jamo}’, {g().state.history.length}번 만에 찾았습니다. 축하합니다!</p>
            <button type="button" onClick={() => g().reset()}>새 게임</button>
          </div>
        )}
      </Show>
      <p class="hint" id="sugg-hint" hidden={!g().suggHint()}>단어를 누르면 위 「추측 입력」에 채워집니다.
        점수가 높을수록 남은 후보에 흔한 자모가 많이 든 단어입니다.</p>
      <p class="msg" role="status" hidden={!g().busy() || g().suggestions().length > 0}>추천을 고르는 중…</p>
      <p
        class={`msg${g().suggMsg()?.error ? " error" : ""}`}
        id="sugg-msg"
        role="status"
        hidden={!g().suggMsg()}
      >{g().suggMsg()?.text ?? ""}</p>
      <ul class="sugg" id="suggestions" hidden={g().suggestions().length === 0}>
        <For each={g().suggestions()}>
          {(s) => (
            <li>
              <button type="button" class="sugg-btn" onClick={() => void g().pickSuggestion(s.word)}>
                <span class="w">{s.word}</span>
                <span class="j">{s.jamo}</span>
                <span class="sc">{`점수 ${s.score.toLocaleString("ko-KR")}`}</span>
              </button>
            </li>
          )}
        </For>
      </ul>
    </section>
  );
}
