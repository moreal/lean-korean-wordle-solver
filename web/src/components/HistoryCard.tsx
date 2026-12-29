import { For, Index, Show } from "solid-js";
import { ScreenshotRow } from "~/components/ScreenshotRow";
import type { Mark } from "~/lib/types";
import type { Game } from "~/state/game";

export function HistoryCard(props: { game: Game }) {
  const g = () => props.game;

  return (
    <section class="card" id="hist-card" hidden={g().state.history.length === 0}>
      <h2>기록</h2>
      <p class="hint" hidden={!g().state.history.some((h) => h.screenshot)}>스크린샷에서 읽은 줄은 사진과 같은지 확인하세요.
        잘못 읽은 타일은 눌러서 고칠 수 있습니다.</p>
      <div id="history">
        <For each={g().state.history}>
          {(h, idx) => (
            <div class="hist-item" classList={{ edited: g().state.editedRow === idx() }}>
              <span class="w">{h.word ?? "?"}</span>
              <Show
                when={h.screenshot}
                fallback={
                  <div class="tiles">
                    <Index each={[...h.jamo]}>
                      {(ch, i) => (
                        <span class={`tile small ${[...h.pattern][i] as Mark}`}>{ch()}</span>
                      )}
                    </Index>
                  </div>
                }
              >
                {(screenshot) => (
                  <ScreenshotRow game={g()} entry={h} screenshot={screenshot()} row={idx()} />
                )}
              </Show>
              <div class="hist-actions">
                <Show when={!h.screenshot}>
                  <button type="button" class="minor" onClick={() => g().editHistory(idx())}>고치기</button>
                </Show>
                <button type="button" class="minor" onClick={() => void g().deleteHistory(idx())}>삭제</button>
              </div>
            </div>
          )}
        </For>
      </div>
    </section>
  );
}
