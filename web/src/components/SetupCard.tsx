import type { Game } from "~/state/game";

export function SetupCard(props: { game: Game; booted: () => boolean }) {
  const g = () => props.game;

  return (
    <section class="card" id="setup-card">
      <h2>1. 게임 설정</h2>
      <div class="row">
        <label>자모 개수 N{" "}
          <input
            type="number"
            id="n"
            min="1"
            value={g().nInput()}
            onInput={(e) => g().setNInput(e.currentTarget.value)}
            disabled={g().state.started}
            aria-describedby="n-hint"
          />
        </label>
        <label>추천 개수{" "}
          <input
            type="number"
            id="k"
            min="1"
            value={g().kInput()}
            onInput={(e) => g().setKInput(e.currentTarget.value)}
            disabled={g().state.started}
            aria-describedby="k-hint"
          />
        </label>
        <button id="start" onClick={() => void g().start()} disabled={!props.booted() || g().state.started}>시작</button>
        <button id="reset" class="minor" hidden={!g().state.started} onClick={() => g().reset()}>새 게임</button>
      </div>
      <p class="hint" id="n-hint">지금 하고 있는 게임의 정답을 자음·모음으로 완전히 분해했을 때의 개수입니다.
        예: <b>코들</b> = ㅋㅗㄷㅡㄹ → 5, <b>왜곡</b> = ㅇㅗㅏㅣㄱㅗㄱ → 7</p>
      <p class="hint" id="k-hint">「시작」을 누르면 첫 추천이 나옵니다. 추천 개수는 한 번에 보여 줄 단어 수입니다.</p>
      <p class="msg error" id="setup-msg" hidden={!g().setupMsg()}>{g().setupMsg() ?? ""}</p>
    </section>
  );
}
