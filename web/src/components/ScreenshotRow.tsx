import { createSignal, For, Index, Show } from "solid-js";
import { JAMO_LETTERS, MARK_CAPTION, MARK_LABEL } from "~/lib/types";
import type { HistoryEntry, Mark, ScreenshotSource } from "~/lib/types";
import type { Game } from "~/state/game";

const MARKS: Mark[] = ["o", "b", "s"];

interface TileValue {
  jamo: string;
  mark: Mark;
}

function TileEditor(props: { value: TileValue; onChange: (value: TileValue) => void; onConfirm: () => void }) {
  return (
    <div class="tile-editor">
      <div class="tiles choices" role="group" aria-label="자모 고치기">
        <For each={JAMO_LETTERS}>
          {(jamo) => (
            <button
              type="button"
              class="tile choice"
              aria-pressed={props.value.jamo === jamo}
              onClick={() => props.onChange({ ...props.value, jamo })}
            >{jamo}</button>
          )}
        </For>
      </div>
      <div class="tiles captioned" role="group" aria-label="판정 고치기">
        <For each={MARKS}>
          {(mark) => (
            <button
              type="button"
              class={`tile ${mark}`}
              data-caption={MARK_CAPTION[mark]}
              aria-label={MARK_LABEL[mark]}
              aria-pressed={props.value.mark === mark}
              onClick={() => props.onChange({ ...props.value, mark })}
            >{props.value.jamo}</button>
          )}
        </For>
        <button type="button" class="push-end" onClick={() => props.onConfirm()}>확인</button>
      </div>
    </div>
  );
}

export function ScreenshotRow(props: { game: Game; entry: HistoryEntry; screenshot: ScreenshotSource; row: number }) {
  const [editedColumn, setEditedColumn] = createSignal<number | null>(null);
  const tileAt = (column: number): TileValue => ({
    jamo: [...props.entry.jamo][column],
    mark: props.entry.pattern[column] as Mark,
  });
  const isDoubtful = (column: number) => props.screenshot.doubtfulTiles[column];
  const label = (column: number) => {
    const { jamo, mark } = tileAt(column);
    return `자모 ${jamo}, 판정 ${MARK_LABEL[mark]}${isDoubtful(column) ? ", 확인 필요" : ""}. 누르면 고칠 수 있습니다`;
  };

  return (
    <div class="screenshot-row">
      <div class="screenshot-board" style={{ "--columns": props.entry.pattern.length }}>
        <img src={props.screenshot.imageUrl} alt="스크린샷에서 잘라 낸 줄" />
        <div class="tiles">
          <Index each={[...props.entry.jamo]}>
            {(jamo, column) => (
              <button
                type="button"
                class={`tile ${tileAt(column).mark}${isDoubtful(column) ? " doubtful" : ""}`}
                aria-expanded={editedColumn() === column}
                aria-label={label(column)}
                onClick={() => setEditedColumn(editedColumn() === column ? null : column)}
              >{jamo()}</button>
            )}
          </Index>
        </div>
      </div>
      <Show when={props.entry.word === null}>
        <p class="hint">사전에 없는 단어입니다. 위 사진과 타일이 같은지 확인하세요.</p>
      </Show>
      <Show when={editedColumn() !== null}>
        <TileEditor
          value={tileAt(editedColumn()!)}
          onChange={(value) => void props.game.correctTile(props.row, editedColumn()!, value)}
          onConfirm={() => {
            const column = editedColumn()!;
            setEditedColumn(null);
            void props.game.correctTile(props.row, column, tileAt(column));
          }}
        />
      </Show>
    </div>
  );
}
