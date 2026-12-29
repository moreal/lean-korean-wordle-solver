import "./app.css";
import { createSignal, onMount } from "solid-js";
import { GuessCard } from "~/components/GuessCard";
import { HelpDialog } from "~/components/HelpDialog";
import { HistoryCard } from "~/components/HistoryCard";
import { LoadingOverlay } from "~/components/LoadingOverlay";
import { ScreenshotCard } from "~/components/ScreenshotCard";
import { SetupCard } from "~/components/SetupCard";
import { SuggestionsCard } from "~/components/SuggestionsCard";
import { UndoBar } from "~/components/UndoBar";
import { bootLean } from "~/lib/lean";
import { HELP_KEY, loadGame, storageGet } from "~/lib/storage";
import { createBootState } from "~/state/boot";
import { createGame } from "~/state/game";

export default function App() {
  const boot = createBootState();
  const game = createGame();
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

        <ScreenshotCard game={game} booted={boot.booted} />
        <SetupCard game={game} booted={boot.booted} />

        <div id="game" hidden={!game.state.started}>
          <GuessCard game={game} />
          <HistoryCard game={game} />
          <SuggestionsCard game={game} />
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
