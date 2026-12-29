import { For, Show } from "solid-js";
import { ScreenshotButton } from "~/components/ScreenshotButton";
import type { Game } from "~/state/game";
import type { ScreenshotImport } from "~/state/screenshot-import";

export function WordCard(props: { game: Game; screenshots: ScreenshotImport }) {
  const g = () => props.game;
  const editedRow = () => g().state.editedRow;

  return (
    <section
      class="card"
      id="word-card"
      classList={{ busy: g().busy() }}
      aria-busy={g().busy() ? "true" : undefined}
    >
      <h2 tabindex="-1">{editedRow() === null
        ? `${g().state.history.length + 1}번째 단어 고르기`
        : `${editedRow()! + 1}번째 단어 고치기`}</h2>
      <p class="hint" id="word-hint">게임에 <b>실제로 입력한 단어</b>를 적고 「다음」을 누르세요.</p>
      <form
        class="row"
        onSubmit={(e) => {
          e.preventDefault();
          void g().decomposeWord();
        }}
      >
        <input
          type="text"
          id="word"
          placeholder="예: 비상"
          autocomplete="off"
          autocapitalize="off"
          enterkeyhint="next"
          spellcheck={false}
          lang="ko"
          aria-label={`단어 (${g().state.n}자모)`}
          aria-describedby="word-hint"
          value={g().wordInput()}
          onInput={(e) => g().onWordInput(e.currentTarget.value)}
        />
        <button type="submit" id="decompose" disabled={g().busy()}>다음</button>
      </form>
      <p class="msg error" id="guess-msg" role="alert" hidden={!g().guessMsg()}>{g().guessMsg() ?? ""}</p>
      <Show
        when={editedRow() === null}
        fallback={<button type="button" class="minor" onClick={() => g().cancelEdit()}>고치기 취소</button>}
      >
        <h3>추천에서 고르기 <span class="total" id="total">{g().totalText()}</span></h3>
        <p class="msg error" id="doubt-msg" role="status" hidden={!g().hasDoubtfulTile()}>확실히 읽지 못한 타일이 있어 추천이 틀릴 수 있습니다.
          기록에서 물음표가 붙은 타일을 눌러 확인하세요.</p>
        <p class="hint" id="sugg-hint" hidden={!g().suggHint()}>점수가 높을수록 남은 후보에 흔한 자모가 많이 든 단어입니다.</p>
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
        <div class="row game-actions">
          <span class="hint">자모 {g().state.n}개 게임</span>
          <ScreenshotButton screenshots={props.screenshots} label="스크린샷 다시 읽기" minor />
          <button type="button" id="reset" class="minor" onClick={() => g().reset()}>새 게임</button>
        </div>
        <p class="msg error" role="alert" hidden={!props.screenshots.failure()}>{props.screenshots.failure() ?? ""}</p>
      </Show>
    </section>
  );
}
