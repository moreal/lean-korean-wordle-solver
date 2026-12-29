import { batch, createSignal } from "solid-js";
import { createStore, produce, unwrap } from "solid-js/store";
import { api, nextPaint } from "~/lib/lean";
import type { ScreenshotBoard } from "~/lib/screenshot/load-screenshot";
import { saveGame } from "~/lib/storage";
import { CYCLE } from "~/lib/types";
import type { DecomposeRes, FindWordRes, HistoryEntry, Mark, SavedGame, Suggestion, SuggestRes } from "~/lib/types";
import { hasTouchKeyboard, reveal } from "~/lib/viewport";

const MAX_SUGGESTIONS = 100;

export interface SuggMsg {
  text: string;
  error: boolean;
}

export interface Undo {
  message: string;
  game: SavedGame;
}

const isAllStrikes = (entry: HistoryEntry) => [...entry.pattern].every((mark) => mark === "s");

/** web/app.js 의 state + DOM 갱신 함수들을 1:1로 옮긴 스토어.
 *  DOM에 직접 쓰던 값(메시지·추천 목록·busy 등)은 전부 시그널이 되고,
 *  show(...) 로 토글하던 가시성은 파생값으로 대체된다. */
export function createGame() {
  const [state, setState] = createStore({
    started: false,
    n: 0,
    k: 10,
    history: [] as HistoryEntry[],
    /** 마지막으로 분해에 성공한 단어 — 타일 행과 함께 커밋된다 */
    word: "",
    jamo: "",
    marks: [] as Mark[],
    prefilled: [] as boolean[],
    editedRow: null as number | null,
    win: false,
  });

  // 폼 입력값 (원본은 비제어 input을 시작 시점에 읽었다)
  const [nInput, setNInput] = createSignal("5");
  const [kInput, setKInput] = createSignal("10");
  const [wordInput, setWordInput] = createSignal("");

  // 메시지·추천 영역
  const [setupMsg, setSetupMsg] = createSignal<string | null>(null);
  const [guessMsg, setGuessMsg] = createSignal<string | null>(null);
  const [suggMsg, setSuggMsg] = createSignal<SuggMsg | null>(null);
  const [suggestions, setSuggestions] = createSignal<Suggestion[]>([]);
  const [totalText, setTotalText] = createSignal("");
  const [suggHint, setSuggHint] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [undo, setUndo] = createSignal<Undo | null>(null);

  let wordInputEl: HTMLInputElement | undefined;

  // 파생 가시성 — 원본의 show(...) 호출 지점들과 일치한다
  const patternVisible = () => state.jamo !== "";
  const winningEntry = () => (state.win ? state.history.find(isAllStrikes) : undefined);
  const prefillHintVisible = () => patternVisible() && state.prefilled.some(Boolean);

  const snapshot = (): SavedGame => structuredClone({ n: state.n, k: state.k, history: unwrap(state.history) });

  function focusWordInput() {
    if (hasTouchKeyboard()) reveal(document.getElementById(state.history.length > 0 ? "hist-card" : "game"), "start");
    else wordInputEl?.focus();
  }

  function focusTiles() {
    const guessCard = document.getElementById("guess-card");
    guessCard?.querySelector<HTMLButtonElement>(".tile")?.focus({ preventScroll: true });
    reveal(guessCard);
  }

  function clearGuess() {
    setState({ word: "", jamo: "", marks: [], prefilled: [] });
  }

  /** 기록에서 자리까지 확정된(strike) 자모를 뽑는다. 확정 안 된 자리는 null.
   *  근거: KoreanWordle/Feedback.lean의 compute는 answer[i] == guess[i]일 때만 그 자리에
   *  strike를 내고, consistentWith는 기록 전체에 대해 compute g cand == p를 강제한다.
   *  따라서 pattern[i] === "s"인 모든 기록에 대해, 추천되는 모든 후보는 그 자리에 반드시
   *  같은 자모를 갖는다 — 프리필은 추측이 아니라 증명된 사실이다. */
  function knownStrikes(): (string | null)[] {
    const known = new Array<string | null>(state.n).fill(null);
    for (const [row, h] of state.history.entries()) {
      if (row === state.editedRow) continue;
      const jamoArr = [...h.jamo];
      const patArr = [...h.pattern];
      for (let i = 0; i < state.n; i++) if (patArr[i] === "s") known[i] = jamoArr[i];
    }
    return known;
  }

  /** 기록이 바뀌었을 때(주로 삭제), 사용자가 손대지 않고 남아 있는 자동 채움 초록만
   *  되돌린다 — 손으로 바꾼 타일은 건드리지 않는다. */
  function reconcilePrefill() {
    if (!patternVisible()) return;
    const known = knownStrikes();
    const jamoArr = [...state.jamo];
    setState(produce((s) => {
      for (let i = 0; i < s.prefilled.length; i++) {
        if (s.prefilled[i] && known[i] !== jamoArr[i]) {
          s.prefilled[i] = false;
          s.marks[i] = "o";
        }
      }
    }));
  }

  let lastSuggestMs = Infinity; // 첫 호출은 항상 오래 걸린다고 가정해 대기 표시를 켠다

  async function refreshSuggestions() {
    const heavy = lastSuggestMs > 80; // 사전 전체(약 36만 단어)를 훑는 호출이라 느릴 수 있다
    if (heavy) {
      setBusy(true);
      await nextPaint();
    }
    const t0 = performance.now();
    const data = await api<SuggestRes>("/api/suggest", {
      n: state.n,
      k: state.k,
      history: state.history.map((h) => ({ jamo: h.jamo, pattern: h.pattern })),
    });
    lastSuggestMs = performance.now() - t0;
    setBusy(false);

    if (data.error) {
      batch(() => {
        setSuggMsg({ text: data.error!, error: true });
        setSuggestions([]);
        setTotalText("");
        setSuggHint(false);
      });
      return;
    }
    batch(() => {
      setSuggMsg(null);
      setTotalText(`(후보 ${data.total.toLocaleString("ko-KR")}개)`);
      setSuggestions(data.suggestions);
      setSuggHint(data.suggestions.length > 0);
      if (data.total === 0) {
        setSuggMsg({
          text: state.history.length === 0
            ? `사전에 ${state.n}자모 단어가 없습니다. 「새 게임」을 눌러 자모 개수를 다시 정하세요.`
            : "조건에 맞는 단어가 없습니다. 기록의 색이 게임과 같은지 확인하고, 다른 줄은 고치거나 삭제하세요. 모두 같다면 정답이 사전에 없는 단어입니다.",
          error: true,
        });
      }
      if (data.total === 1) {
        setSuggMsg({ text: "후보가 하나 남았습니다. 사전에 있는 단어라면 이 단어가 정답입니다.", error: false });
      }
    });
  }

  async function decomposeWord() {
    const word = wordInput().trim();
    batch(() => {
      setGuessMsg(null);
      clearGuess();
    });
    if (!word) { setGuessMsg("게임에 입력한 단어를 적어 주세요."); return; }
    const data = await api<DecomposeRes>("/api/decompose", { word });
    if (data.error) { setGuessMsg(data.error); return; }
    if (data.size !== state.n) {
      setGuessMsg(`‘${word}’ = ${data.jamo}, ${data.size}자모입니다. 이 게임에는 ${state.n}자모 단어를 넣어야 합니다.`);
      return;
    }
    const known = knownStrikes();
    const jamoArr = [...data.jamo];
    // 자모가 실제로 같은 자리에서만 초록을 넣는다 — 손으로 친 엉뚱한 단어에
    // 잘못된 초록이 붙지 않도록 하는 안전장치.
    const prefilled = jamoArr.map((c, i) => known[i] !== null && known[i] === c);
    setState({
      jamo: data.jamo,
      word,
      prefilled,
      marks: prefilled.map((p) => (p ? "s" : "o") as Mark),
    });
    focusTiles();
  }

  function beginGame({ n, k, history }: SavedGame) {
    batch(() => {
      setNInput(String(n));
      setKInput(String(k));
      setSetupMsg(null);
      setGuessMsg(null);
      setSuggestions([]);
      setTotalText("");
      setSuggMsg(null);
      setSuggHint(false);
      setUndo(null);
      setWordInput("");
      setState({
        started: true,
        n,
        k,
        history,
        word: "", jamo: "", marks: [], prefilled: [],
        editedRow: null,
        win: false,
      });
    });
  }

  async function start() {
    const n = Number(nInput());
    const k = Number(kInput());
    if (!Number.isInteger(n) || n < 1) { setSetupMsg("자모 개수에는 1 이상의 정수를 넣어 주세요."); return; }
    if (!Number.isInteger(k) || k < 1 || k > MAX_SUGGESTIONS) {
      setSetupMsg(`추천 개수에는 1부터 ${MAX_SUGGESTIONS}까지의 정수를 넣어 주세요.`);
      return;
    }
    beginGame({ n, k, history: [] });
    await updateSuggestions();
    focusWordInput();
  }

  async function restore(game: SavedGame) {
    beginGame(game);
    await updateSuggestions();
  }

  async function applyUndo() {
    const last = undo();
    if (!last) return;
    if (!state.started || state.n !== last.game.n) {
      await restore(last.game);
      return;
    }
    cancelEdit();
    setUndo(null);
    setState({ history: last.game.history });
    reconcilePrefill();
    await updateSuggestions();
  }

  function reset() {
    const previous = snapshot();
    saveGame(null);
    batch(() => {
      setUndo(previous.history.length > 0 ? { message: "기록을 모두 지웠습니다.", game: previous } : null);
      setState({
        started: false,
        history: [],
        word: "", jamo: "", marks: [], prefilled: [],
        editedRow: null,
        win: false,
      });
      setWordInput("");
    });
  }

  /** 원본의 word input 리스너 — 분해 이후 입력을 다시 고치면, 지금 떠 있는 타일 행은
   *  이전 단어 기준이라 그대로 커밋하면 기록과 화면이 어긋난다. 입력이 바뀌는 순간
   *  닫아서 다시 「자모 분해」를 누르게 한다. */
  function onWordInput(value: string) {
    if (value === wordInput()) return;
    setWordInput(value);
    setGuessMsg(null);
    if (patternVisible()) clearGuess();
  }

  function cycleMark(i: number) {
    setState(produce((s) => {
      s.marks[i] = CYCLE[s.marks[i]];
      s.prefilled[i] = false; // 손댄 순간 "자동 채움" 표시는 의미가 없어진다
    }));
  }

  async function findWord(jamo: string): Promise<string | null> {
    return (await api<FindWordRes>("/api/find-word", { jamo })).word;
  }

  async function updateSuggestions() {
    saveGame(snapshot());
    const isWon = state.history.some(isAllStrikes);
    setState({ win: isWon });
    if (!isWon) {
      await refreshSuggestions();
      return;
    }
    batch(() => {
      setTotalText("");
      setSuggestions([]);
      setSuggMsg(null);
      setSuggHint(false);
    });
  }

  async function startFromScreenshot(board: ScreenshotBoard) {
    const history = await Promise.all(board.rows.map(async ({ tiles, imageUrl }): Promise<HistoryEntry> => {
      const jamo = tiles.map((tile) => tile.jamo).join("");
      return {
        word: await findWord(jamo),
        jamo,
        pattern: tiles.map((tile) => tile.mark).join(""),
        screenshot: { imageUrl, doubtfulTiles: tiles.map((tile) => tile.isDoubtful) },
      };
    }));
    const previous = snapshot();
    const k = Number(kInput());
    const isValidK = Number.isInteger(k) && k >= 1 && k <= MAX_SUGGESTIONS;
    beginGame({ n: board.columns, k: isValidK ? k : 10, history });
    if (previous.history.length > 0) {
      setUndo({ message: "기록을 스크린샷 내용으로 바꿨습니다.", game: previous });
    }
    await updateSuggestions();
  }

  async function correctTile(row: number, column: number, tile: { jamo: string; mark: Mark }) {
    const { jamo, pattern } = state.history[row];
    const correctedJamo = [...jamo].with(column, tile.jamo).join("");
    const word = await findWord(correctedJamo);
    setState("history", row, produce((h) => {
      h.word = word;
      h.jamo = correctedJamo;
      h.pattern = [...pattern].with(column, tile.mark).join("");
      if (h.screenshot) h.screenshot.doubtfulTiles[column] = false;
    }));
    setUndo(null);
    reconcilePrefill();
    await updateSuggestions();
  }

  const hasDoubtfulTile = () =>
    state.history.some((h) => h.screenshot?.doubtfulTiles.some(Boolean));

  async function commit() {
    const pattern = state.marks.join("");
    batch(() => {
      setState(produce((s) => {
        s.history.splice(s.editedRow ?? s.history.length, 1, { word: s.word, jamo: s.jamo, pattern });
        s.editedRow = null;
      }));
      setWordInput("");
      setUndo(null);
      clearGuess();
    });
    await updateSuggestions();
    if (state.win) reveal(document.getElementById("hist-card"), "start");
    else focusWordInput();
  }

  async function deleteHistory(idx: number) {
    const previous = snapshot();
    cancelEdit();
    setState(produce((s) => { s.history.splice(idx, 1); }));
    setUndo({ message: "기록 한 줄을 삭제했습니다.", game: previous });
    reconcilePrefill();
    await updateSuggestions();
  }

  function editHistory(idx: number) {
    const { word, jamo, pattern } = state.history[idx];
    batch(() => {
      setGuessMsg(null);
      setWordInput(word ?? "");
      setState({
        editedRow: idx,
        word: word ?? "",
        jamo,
        marks: [...pattern] as Mark[],
        prefilled: [...jamo].map(() => false),
      });
    });
    focusTiles();
  }

  function cancelEdit() {
    if (state.editedRow === null) return;
    batch(() => {
      setGuessMsg(null);
      setWordInput("");
      setState({ editedRow: null });
      clearGuess();
    });
  }

  async function pickSuggestion(word: string) {
    cancelEdit();
    setWordInput(word);
    await decomposeWord();
  }

  return {
    state,
    nInput, setNInput,
    kInput, setKInput,
    wordInput, onWordInput,
    setupMsg, guessMsg, suggMsg,
    suggestions, totalText, suggHint, busy,
    patternVisible, prefillHintVisible, winningEntry,
    undo, applyUndo, dismissUndo: () => setUndo(null),
    registerWordInput: (el: HTMLInputElement) => { wordInputEl = el; },
    hasDoubtfulTile,
    start, restore, startFromScreenshot, correctTile, reset, decomposeWord, cycleMark, commit, deleteHistory, editHistory, cancelEdit, pickSuggestion,
  };
}

export type Game = ReturnType<typeof createGame>;
