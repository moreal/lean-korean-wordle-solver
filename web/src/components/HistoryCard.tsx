import { For, Index } from "solid-js";
import type { Mark } from "~/lib/types";
import type { Game } from "~/state/game";

export function HistoryCard(props: { game: Game }) {
  const g = () => props.game;

  return (
    <section class="card" id="hist-card" hidden={g().state.history.length === 0}>
      <h2>기록</h2>
      <div id="history">
        <For each={g().state.history}>
          {(h, idx) => (
            <div class="hist-item">
              <span class="w">{h.word}</span>
              <div class="tiles">
                <Index each={[...h.jamo]}>
                  {(ch, i) => (
                    <span class={`tile small ${[...h.pattern][i] as Mark}`}>{ch()}</span>
                  )}
                </Index>
              </div>
              <button type="button" class="minor" onClick={() => void g().deleteHistory(idx())}>삭제</button>
            </div>
          )}
        </For>
      </div>
    </section>
  );
}
