import type { Game } from "~/state/game";

export function ResultCard(props: { game: Game }) {
  const g = () => props.game;
  const answer = () => g().winningEntry()?.word ?? g().winningEntry()?.jamo;

  return (
    <section class="card" id="result-card">
      <h2 tabindex="-1">정답</h2>
      <p class="msg success" id="win-msg">‘{answer()}’, {g().state.history.length}번 만에 찾았습니다. 축하합니다!</p>
      <button type="button" id="reset" onClick={() => g().reset()}>새 게임</button>
    </section>
  );
}
