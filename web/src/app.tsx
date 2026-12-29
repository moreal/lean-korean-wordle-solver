import "./app.css";
import { createEffect, createSignal, Match, on, onCleanup, onMount, Switch } from "solid-js";
import { HelpDialog } from "~/components/HelpDialog";
import { HistoryCard } from "~/components/HistoryCard";
import { LoadingOverlay } from "~/components/LoadingOverlay";
import { MarkCard } from "~/components/MarkCard";
import { ResultCard } from "~/components/ResultCard";
import { ScreenshotCard } from "~/components/ScreenshotCard";
import { SetupCard } from "~/components/SetupCard";
import { StepBar } from "~/components/StepBar";
import { UndoBar } from "~/components/UndoBar";
import { WordCard } from "~/components/WordCard";
import { bootLean } from "~/lib/lean";
import { HELP_KEY, loadGame, storageGet } from "~/lib/storage";
import { hasTouchKeyboard } from "~/lib/viewport";
import { createBootState } from "~/state/boot";
import { createGame } from "~/state/game";
import type { Phase } from "~/state/game";
import { createScreenshotImport } from "~/state/screenshot-import";

function focusTarget(phase: Phase): string {
  if (phase === "mark") return "#pattern-tiles .tile";
  if (phase === "word" && !hasTouchKeyboard()) return "#word";
  return "#phase h2[tabindex]";
}

export default function App() {
  const boot = createBootState();
  const game = createGame();
  const screenshots = createScreenshotImport(game, boot.booted);
  const [helpOpen, setHelpOpen] = createSignal(false);

  let overlayEl: HTMLDivElement | undefined;
  let helpOpenBtn: HTMLButtonElement | undefined;

  async function runBoot() {
    try {
      const { note } = await bootLean({ phase: boot.setPhase, progress: boot.setProgress });
      boot.setBooted(true); // 시작 버튼 활성 + main 의 inert/aria-busy 해제
      boot.setNote(note);
      const savedGame = loadGame();
      if (savedGame) await game.restore(savedGame);
      window.__kwordleBooted = true;
      boot.setFading(true);
      await new Promise<void>((resolve) => {
        let finished = false;
        const finish = () => { if (!finished) { finished = true; boot.setHidden(true); resolve(); } };
        overlayEl?.addEventListener("transitionend", finish, { once: true });
        setTimeout(finish, 500); // transitionend가 안 오는 경우(감춰진 탭 등)의 안전망
      });
      if (!storageGet(HELP_KEY)) setHelpOpen(true);
    } catch (e) {
      boot.setError({
        title: "초기화에 실패했습니다.",
        detail: e instanceof Error ? e.message : String(e),
      });
    }
  }

  onMount(() => { void runBoot(); });

  createEffect(on(game.phase, (phase) => {
    window.scrollTo(0, 0);
    document.querySelector<HTMLElement>(focusTarget(phase))?.focus({ preventScroll: true });
    const canReuseEntry = history.state?.isPhaseEntry === true;
    if (phase === "mark" && !canReuseEntry) history.pushState({ isPhaseEntry: true }, "");
  }, { defer: true }));

  onMount(() => {
    const leaveMarkPhase = () => { if (game.phase() === "mark") game.returnToWord(); };
    window.addEventListener("popstate", leaveMarkPhase);
    onCleanup(() => window.removeEventListener("popstate", leaveMarkPhase));
  });

  return (
    <>
      <LoadingOverlay boot={boot} ref={(el) => (overlayEl = el)} />

      <main inert={!boot.booted()} aria-busy={boot.booted() ? undefined : "true"}>
        <header class="page-head">
          <h1>한국어 자모 Wordle 솔버</h1>
          <button
            type="button"
            id="help-open"
            class="icon minor"
            aria-label="사용법 열기"
            title="사용법"
            onClick={() => setHelpOpen(true)}
            ref={(el) => (helpOpenBtn = el)}
          >?</button>
        </header>

        <StepBar phase={game.phase()} />

        <div id="phase">
          <Switch>
            <Match when={game.phase() === "setup"}>
              <ScreenshotCard screenshots={screenshots} />
              <SetupCard game={game} booted={boot.booted} />
            </Match>
            <Match when={game.phase() === "word"}>
              <HistoryCard game={game} />
              <WordCard game={game} screenshots={screenshots} />
            </Match>
            <Match when={game.phase() === "mark"}>
              <MarkCard game={game} />
              <HistoryCard game={game} />
            </Match>
            <Match when={game.phase() === "done"}>
              <ResultCard game={game} />
              <HistoryCard game={game} />
            </Match>
          </Switch>
        </div>

        <footer class="about">
          <span>EmitJS — 서버 없음, Lean→JS 백엔드</span>
          <span id="boot-note" hidden={!boot.note()}>{boot.note()}</span>
          <a href="https://github.com/moreal/lean-korean-wordle-solver">GitHub</a>
        </footer>
      </main>

      <UndoBar game={game} />
      <HelpDialog open={helpOpen} onClose={() => { setHelpOpen(false); helpOpenBtn?.focus(); }} />
    </>
  );
}
