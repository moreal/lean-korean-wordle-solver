import { Show } from "solid-js";
import type { Game } from "~/state/game";

export function UndoBar(props: { game: Game }) {
  const g = () => props.game;

  return (
    <div class="undo-bar" role="status">
      <Show when={g().undo()}>
        {(undo) => (
          <div class="undo-body">
            <span>{undo().message}</span>
            <button type="button" onClick={() => void g().applyUndo()}>되돌리기</button>
            <button type="button" class="icon minor" aria-label="알림 닫기" onClick={() => g().dismissUndo()}>×</button>
          </div>
        )}
      </Show>
    </div>
  );
}
