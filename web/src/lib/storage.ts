export const HELP_KEY = "kwordle.helpSeen.v1";

export function storageGet(k: string): string | null {
  try { return localStorage.getItem(k); } catch { return null; }
}

export function storageSet(k: string, v: string): void {
  try { localStorage.setItem(k, v); } catch { /* 프라이빗 모드 등 — 무시 */ }
}
