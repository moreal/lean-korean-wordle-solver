import { Show } from "solid-js";
import type { Game } from "~/state/game";

export function SetupCard(props: { game: Game; booted: () => boolean }) {
  const g = () => props.game;

  return (
    <section class="card" id="setup-card">
      <h2>1. 게임 설정</h2>
      <Show
        when={!g().state.started}
        fallback={
          <div class="row">
            <span id="setup-summary">자모 <b>{g().state.n}개</b> · 추천 <b>{g().state.k}개</b>씩</span>
            <button type="button" id="reset" class="minor push-end" onClick={() => g().reset()}>새 게임</button>
          </div>
        }
      >
        <form
          class="row"
          novalidate
          onSubmit={(e) => {
            e.preventDefault();
            void g().start();
          }}
        >
          <label>자모 개수 N{" "}
            <input
              type="number"
              id="n"
              min="1"
              inputmode="numeric"
              value={g().nInput()}
              onInput={(e) => g().setNInput(e.currentTarget.value)}
              aria-describedby="n-hint"
            />
          </label>
          <label>추천 개수{" "}
            <input
              type="number"
              id="k"
              min="1"
              max="100"
              inputmode="numeric"
              value={g().kInput()}
              onInput={(e) => g().setKInput(e.currentTarget.value)}
              aria-describedby="k-hint"
            />
          </label>
          <button type="submit" id="start" disabled={!props.booted()}>시작</button>
        </form>
        <p class="msg error" id="setup-msg" role="alert" hidden={!g().setupMsg()}>{g().setupMsg() ?? ""}</p>
        <p class="hint" id="n-hint">지금 하고 있는 게임의 정답을 자음·모음으로 완전히 분해했을 때의 개수입니다.
          예: <b>코들</b> = ㅋㅗㄷㅡㄹ → 5, <b>왜곡</b> = ㅇㅗㅏㅣㄱㅗㄱ → 7</p>
        <p class="hint" id="k-hint">「시작」을 누르면 첫 추천이 나옵니다. 추천 개수는 한 번에 보여 줄 단어 수입니다.</p>
      </Show>
    </section>
  );
}
