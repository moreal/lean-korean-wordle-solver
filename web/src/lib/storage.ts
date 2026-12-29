import type { SavedGame } from "./types";

export const HELP_KEY = "kwordle.helpSeen.v1";
const GAME_KEY = "kwordle.game.v1";

export function storageGet(k: string): string | null {
  try { return localStorage.getItem(k); } catch { return null; }
}

export function storageSet(k: string, v: string): void {
  try { localStorage.setItem(k, v); } catch { /* 프라이빗 모드 등 — 무시 */ }
}

export function loadGame(): SavedGame | null {
  try {
    const game = JSON.parse(sessionStorage.getItem(GAME_KEY) ?? "null");
    return Array.isArray(game?.history) ? game : null;
  } catch {
    return null;
  }
}

export function saveGame(game: SavedGame | null): void {
  try {
    if (game) sessionStorage.setItem(GAME_KEY, JSON.stringify(game));
    else sessionStorage.removeItem(GAME_KEY);
  } catch {
    return;
  }
}
