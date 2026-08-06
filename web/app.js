// web/app.js — index.html(로컬 서버)과 emitjs.html(GitHub Pages) 공용 UI 로직.
// 두 파일은 각자의 방식으로 api(path, body) 함수를 만들어 initApp에 넘기기만 하면 된다
// (index.html: fetch로 HTTP API 호출, emitjs.html: 방출된 Lean 함수를 직접 호출).
"use strict";

const $ = (id) => document.getElementById(id);

const state = { n: 0, k: 10, history: [], jamo: "", word: "", marks: [], prefilled: [] };
const CYCLE = { o: "b", b: "s", s: "o" };
const MARK_LABEL = { o: "미포함", b: "포함, 다른 자리", s: "자리까지 일치" };

let apiCall = null;

function show(el, on) { if (el) el.hidden = !on; }
/** 항상 클래스를 명시적으로 다시 세팅한다 — 예전 코드는 "후보 없음" 메시지를 평문으로
 *  띄운 뒤 error 클래스를 영영 못 되돌려서, 그 다음 진짜 에러도 평문 색으로 나왔다. */
function setError(el, msg) {
  if (!el) return;
  el.textContent = msg ?? "";
  el.className = "msg" + (msg ? " error" : "");
  show(el, !!msg);
}
function setInfo(el, msg) {
  if (!el) return;
  el.textContent = msg ?? "";
  el.className = "msg";
  show(el, !!msg);
}

function tileLabel(ch, mark, pre) {
  return `자모 ${ch}, 판정 ${MARK_LABEL[mark]}${pre ? " (기록에서 자동 채움)" : ""}. 누르면 ${MARK_LABEL[CYCLE[mark]]}(으)로 바뀝니다`;
}

/** clickable 타일 행은 pre(같은 길이 배열)를 받아 그 자리를 클릭하면 pre[i]도 함께 꺼진다
 *  — "자동 채움" 표시는 사용자가 손댄 순간 의미가 없어지므로. history 행(clickable=false)은
 *  pre 없이 호출된다. */
function renderTiles(container, jamo, marks, clickable, pre = []) {
  if (!container) return;
  container.replaceChildren(...[...jamo].map((ch, i) => {
    const t = document.createElement(clickable ? "button" : "span");
    if (clickable) t.type = "button";
    const paint = () => {
      t.className = `tile ${clickable ? "" : "small"} ${marks[i]}` + (pre[i] ? " pre" : "");
      if (clickable) t.setAttribute("aria-label", tileLabel(ch, marks[i], pre[i]));
    };
    t.textContent = ch;
    paint();
    if (clickable) {
      t.addEventListener("click", () => {
        state.marks[i] = CYCLE[state.marks[i]];
        pre[i] = false;
        paint();
        show($("prefill-hint"), state.prefilled.some(Boolean));
      });
    }
    return t;
  }));
}

/** 기록에서 자리까지 확정된(strike) 자모를 뽑는다. 확정 안 된 자리는 null.
 *  근거: KoreanWordle/Feedback.lean의 compute는 answer[i] == guess[i]일 때만 그 자리에
 *  strike를 내고, consistentWith는 기록 전체에 대해 compute g cand == p를 강제한다.
 *  따라서 pattern[i] === "s"인 모든 기록에 대해, 추천되는 모든 후보는 그 자리에 반드시
 *  같은 자모를 갖는다 — 프리필은 추측이 아니라 증명된 사실이다. */
function knownStrikes() {
  const known = new Array(state.n).fill(null);
  for (const h of state.history) {
    const jamoArr = [...h.jamo];
    const patArr = [...h.pattern];
    for (let i = 0; i < state.n; i++) if (patArr[i] === "s") known[i] = jamoArr[i];
  }
  return known;
}

/** 기록이 바뀌었을 때(주로 삭제), 사용자가 손대지 않고 남아 있는 자동 채움 초록만
 *  되돌린다 — 손으로 바꾼 타일은 건드리지 않는다. */
function reconcilePrefill() {
  const area = $("pattern-area");
  if (!area || area.hidden || !state.jamo) return;
  const known = knownStrikes();
  const jamoArr = [...state.jamo];
  let changed = false;
  for (let i = 0; i < state.prefilled.length; i++) {
    if (state.prefilled[i] && known[i] !== jamoArr[i]) {
      state.prefilled[i] = false;
      state.marks[i] = "o";
      changed = true;
    }
  }
  if (changed) renderTiles($("pattern-tiles"), state.jamo, state.marks, true, state.prefilled);
  show($("prefill-hint"), state.prefilled.some(Boolean));
}

function renderHistory() {
  show($("hist-card"), state.history.length > 0);
  $("history")?.replaceChildren(...state.history.map((h, idx) => {
    const div = document.createElement("div");
    div.className = "hist-item";
    const w = document.createElement("span");
    w.className = "w";
    w.textContent = h.word;
    const tiles = document.createElement("div");
    tiles.className = "tiles";
    renderTiles(tiles, h.jamo, [...h.pattern], false);
    const del = document.createElement("button");
    del.type = "button";
    del.className = "minor";
    del.textContent = "삭제";
    del.addEventListener("click", () => {
      state.history.splice(idx, 1);
      show($("win-msg"), false);
      renderHistory();
      reconcilePrefill();
      refreshSuggestions();
    });
    div.append(w, tiles, del);
    return div;
  }));
}

let lastSuggestMs = Infinity; // 첫 호출은 항상 오래 걸린다고 가정해 대기 표시를 켠다

async function refreshSuggestions() {
  const heavy = lastSuggestMs > 80; // 사전 전체(약 36만 단어)를 훑는 호출이라 느릴 수 있다
  const card = $("sugg-card");
  if (heavy) {
    card?.setAttribute("aria-busy", "true");
    card?.classList.add("busy");
    if ($("commit")) $("commit").disabled = true;
    if ($("decompose")) $("decompose").disabled = true;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }
  const t0 = performance.now();
  const data = await apiCall("/api/suggest", {
    n: state.n, k: state.k,
    history: state.history.map((h) => ({ word: h.word, pattern: h.pattern })),
  });
  lastSuggestMs = performance.now() - t0;
  card?.removeAttribute("aria-busy");
  card?.classList.remove("busy");
  if ($("commit")) $("commit").disabled = false;
  if ($("decompose")) $("decompose").disabled = false;

  if (data.error) { setError($("sugg-msg"), data.error); show($("sugg-hint"), false); return; }
  setError($("sugg-msg"), null);
  $("total") && ($("total").textContent = `(후보 ${data.total}개)`);
  $("suggestions")?.replaceChildren(...data.suggestions.map((s) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sugg-btn";
    btn.innerHTML = `<span class="w"></span><span class="j"></span><span class="sc"></span>`;
    btn.querySelector(".w").textContent = s.word;
    btn.querySelector(".j").textContent = s.jamo;
    btn.querySelector(".sc").textContent = `점수 ${s.score}`;
    btn.addEventListener("click", () => { $("word").value = s.word; decomposeWord(); });
    li.appendChild(btn);
    return li;
  }));
  show($("sugg-hint"), data.suggestions.length > 0);
  if (data.total === 0) {
    setInfo($("sugg-msg"), "후보가 없습니다 — 지금까지의 입력이 서로 모순이거나, 정답이 사전에 없습니다.");
  }
}

async function decomposeWord() {
  const word = $("word").value.trim();
  setError($("guess-msg"), null);
  show($("pattern-area"), false);
  show($("prefill-hint"), false);
  state.word = ""; state.jamo = ""; state.marks = []; state.prefilled = [];
  if (!word) return;
  const data = await apiCall("/api/decompose", { word });
  if (data.error) { setError($("guess-msg"), data.error); return; }
  if (data.size !== state.n) {
    setError($("guess-msg"),
      `'${word}'은(는) ${data.size}자모입니다 (기대: ${state.n}자모, 분해: ${data.jamo})`);
    return;
  }
  state.jamo = data.jamo;
  state.word = word;
  const known = knownStrikes();
  const jamoArr = [...data.jamo];
  // 자모가 실제로 같은 자리에서만 초록을 넣는다 — 손으로 친 엉뚱한 단어에
  // 잘못된 초록이 붙지 않도록 하는 안전장치.
  state.prefilled = jamoArr.map((c, i) => known[i] !== null && known[i] === c);
  state.marks = state.prefilled.map((p) => (p ? "s" : "o"));
  renderTiles($("pattern-tiles"), state.jamo, state.marks, true, state.prefilled);
  show($("pattern-area"), true);
  show($("prefill-hint"), state.prefilled.some(Boolean));
}

function wireGame() {
  $("start")?.addEventListener("click", async () => {
    const n = parseInt($("n").value, 10);
    const k = parseInt($("k").value, 10);
    if (!Number.isInteger(n) || n < 1) { setError($("setup-msg"), "N은 1 이상의 자연수여야 합니다."); return; }
    setError($("setup-msg"), null);
    Object.assign(state, {
      n, k: Number.isInteger(k) && k > 0 ? k : 10,
      history: [], jamo: "", word: "", marks: [], prefilled: [],
    });
    show($("game"), true);
    show($("reset"), true);
    show($("win-msg"), false);
    show($("prefill-hint"), false);
    $("n").disabled = $("k").disabled = $("start").disabled = true;
    renderHistory();
    await refreshSuggestions();
    $("word").focus();
  });

  $("reset")?.addEventListener("click", () => {
    $("n").disabled = $("k").disabled = $("start").disabled = false;
    show($("game"), false);
    show($("reset"), false);
    show($("win-msg"), false);
    show($("prefill-hint"), false);
    $("word").value = "";
    show($("pattern-area"), false);
    Object.assign(state, { history: [], jamo: "", word: "", marks: [], prefilled: [] });
  });

  $("decompose")?.addEventListener("click", decomposeWord);
  $("word")?.addEventListener("keydown", (e) => { if (e.key === "Enter") decomposeWord(); });
  // 자모 분해 이후 입력을 다시 고치면, 지금 떠 있는 타일 행은 이전 단어 기준이라
  // 그대로 커밋하면 기록에 저장되는 word와 화면의 타일이 어긋난다. 입력이 바뀌는 순간
  // 닫아서 다시 「자모 분해」를 누르게 한다.
  $("word")?.addEventListener("input", () => {
    if ($("pattern-area")?.hidden === false) {
      show($("pattern-area"), false);
      show($("prefill-hint"), false);
      state.word = ""; state.jamo = ""; state.marks = []; state.prefilled = [];
    }
  });

  $("commit")?.addEventListener("click", async () => {
    const pattern = state.marks.join("");
    state.history.push({ word: state.word, jamo: state.jamo, pattern });
    $("word").value = "";
    state.word = ""; state.jamo = ""; state.marks = []; state.prefilled = [];
    show($("pattern-area"), false);
    show($("prefill-hint"), false);
    renderHistory();
    if ([...pattern].every((c) => c === "s")) {
      show($("win-msg"), true);
      $("total") && ($("total").textContent = "");
      $("suggestions")?.replaceChildren();
      setError($("sugg-msg"), null);
      show($("sugg-hint"), false);
      return;
    }
    show($("win-msg"), false);
    await refreshSuggestions();
    $("word").focus();
  });
}

// ── 도움말 다이얼로그 ───────────────────────────────────────────────
const HELP_KEY = "kwordle.helpSeen.v1";
function storageGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function storageSet(k, v) { try { localStorage.setItem(k, v); } catch { /* 프라이빗 모드 등 — 무시 */ } }

let helpStep = 1;
let demoTimer = null;
function stopDemo() { if (demoTimer) { clearInterval(demoTimer); demoTimer = null; } }
function playStep3Demo() {
  stopDemo();
  if (helpStep !== 3) return;
  const tile = $("help-demo-tile");
  const label = $("help-demo-label");
  if (!tile || !label) return;
  const order = ["o", "b", "s"];
  let idx = 0;
  const tick = () => {
    const m = order[idx % order.length];
    tile.className = `tile ${m}`;
    label.textContent = MARK_LABEL[m];
    idx++;
  };
  tick();
  demoTimer = setInterval(tick, 1100);
}
function renderHelpStep() {
  document.querySelectorAll(".help-step").forEach((el) => {
    el.hidden = Number(el.dataset.step) !== helpStep;
  });
  if ($("help-count")) $("help-count").textContent = `${helpStep} / 4`;
  show($("help-prev"), helpStep > 1);
  show($("help-skip"), helpStep === 1);
  if ($("help-next")) $("help-next").textContent = helpStep === 4 ? "시작하기" : "다음 →";
  playStep3Demo();
}

export function openHelp() {
  const dlg = $("help");
  if (!dlg) return;
  helpStep = 1;
  renderHelpStep();
  document.documentElement.classList.add("modal-open");
  if (typeof dlg.showModal === "function") dlg.showModal();
  else dlg.setAttribute("open", "");
}

export function maybeAutoOpenHelp() {
  if (!storageGet(HELP_KEY)) openHelp();
}

function wireHelp() {
  const dlg = $("help");
  if (!dlg) return;
  $("help-open")?.addEventListener("click", openHelp);
  $("help-next")?.addEventListener("click", () => {
    if (helpStep < 4) { helpStep++; renderHelpStep(); } else { dlg.close(); }
  });
  $("help-prev")?.addEventListener("click", () => {
    if (helpStep > 1) { helpStep--; renderHelpStep(); }
  });
  $("help-skip")?.addEventListener("click", () => dlg.close());
  $("help-try")?.addEventListener("click", () => {
    const el = $("help-try");
    const next = CYCLE[el.dataset.m || "o"];
    el.dataset.m = next;
    el.className = `tile ${next}`;
    if ($("help-try-label")) $("help-try-label").textContent = MARK_LABEL[next];
  });
  dlg.addEventListener("close", () => {
    document.documentElement.classList.remove("modal-open");
    stopDemo();
    storageSet(HELP_KEY, "1");
    $("help-open")?.focus();
  });
  // 배경(::backdrop 자리) 클릭 시 닫기 — 다이얼로그는 padding:0이라 자식이 전체를
  // 채우므로 target === dlg는 정확히 바깥을 눌렀을 때만 참이다.
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" && helpStep < 4) { helpStep++; renderHelpStep(); }
    else if (e.key === "ArrowLeft" && helpStep > 1) { helpStep--; renderHelpStep(); }
  });
}

/** emitjs.html의 로딩 오버레이 전용 제어판. index.html에는 해당 엘리먼트가 없으므로
 *  모든 메서드가 null 체크로 조용히 아무 것도 안 한다. */
export const boot = {
  phase(text) { if ($("load-msg")) $("load-msg").textContent = text; },
  /** frac: 0..1 이면 확정 진행률(transform: scaleX), null이면 불확정(셔틀 애니메이션). */
  progress(frac) {
    const bar = $("load-bar");
    const fill = $("load-bar-fill");
    if (!bar || !fill) return;
    if (frac === null) {
      bar.classList.add("indet");
      fill.style.transform = "";
    } else {
      bar.classList.remove("indet");
      fill.style.transform = `scaleX(${Math.max(0, Math.min(1, frac))})`;
    }
  },
  async done(note) {
    const main = document.querySelector("main");
    if (main) { main.removeAttribute("inert"); main.removeAttribute("aria-busy"); }
    if ($("boot-note") && note) { $("boot-note").textContent = note; show($("boot-note"), true); }
    window.__kwordleBooted = true;
    const overlay = $("loading");
    if (!overlay) { maybeAutoOpenHelp(); return; }
    overlay.classList.add("done");
    await new Promise((resolve) => {
      let finished = false;
      const finish = () => { if (finished) return; finished = true; overlay.hidden = true; resolve(); };
      overlay.addEventListener("transitionend", finish, { once: true });
      setTimeout(finish, 500); // transitionend가 안 오는 경우(감춰진 탭 등)의 안전망
    });
    maybeAutoOpenHelp();
  },
  fail(title, detail) {
    window.showBootError?.(title, detail);
  },
};

/** api(path, body) => Promise<object>를 받아 UI 전체를 연결한다.
 *  index.html은 fetch 기반, emitjs.html은 방출된 Lean 함수를 직접 호출하는 버전을 넘긴다. */
export function initApp({ api }) {
  apiCall = api;
  wireGame();
  wireHelp();
}
