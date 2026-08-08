import { createSignal } from "solid-js";

export interface BootError {
  title: string;
  detail?: string;
}

/** 로딩 오버레이가 그리는 부팅 진행 상태. app.tsx 의 부팅 시퀀스가 채운다. */
export function createBootState() {
  const [phase, setPhase] = createSignal("Lean 모듈을 준비하는 중…");
  const [progress, setProgress] = createSignal<number | null>(null);
  const [error, setError] = createSignal<BootError | null>(null);
  const [booted, setBooted] = createSignal(false);
  const [note, setNote] = createSignal("");
  /** done 클래스(페이드아웃 트랜지션) → 트랜지션 종료 후 hidden */
  const [fading, setFading] = createSignal(false);
  const [hidden, setHidden] = createSignal(false);
  return {
    phase, setPhase,
    progress, setProgress,
    error, setError,
    booted, setBooted,
    note, setNote,
    fading, setFading,
    hidden, setHidden,
  };
}

export type BootState = ReturnType<typeof createBootState>;
