import { For } from "solid-js";
import type { Phase } from "~/state/game";

const STEPS: { phase: Phase; label: string }[] = [
  { phase: "setup", label: "게임 설정" },
  { phase: "word", label: "단어 고르기" },
  { phase: "mark", label: "색 옮기기" },
  { phase: "done", label: "정답" },
];

export function StepBar(props: { phase: Phase }) {
  return (
    <ol class="steps" aria-label="진행 단계">
      <For each={STEPS}>
        {(step) => <li aria-current={props.phase === step.phase ? "step" : undefined}>{step.label}</li>}
      </For>
    </ol>
  );
}
