export type Mark = "o" | "b" | "s";

export const JAMO_LETTERS = [..."ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎㅏㅑㅓㅕㅗㅛㅜㅠㅡㅣ"];

export const CYCLE: Record<Mark, Mark> = { o: "b", b: "s", s: "o" };
export const MARK_LABEL: Record<Mark, string> = {
  o: "미포함",
  b: "포함, 다른 자리",
  s: "자리까지 일치",
};
export const MARK_CAPTION: Record<Mark, string> = { o: "없음", b: "있음", s: "일치" };

export interface ScreenshotSource {
  imageUrl: string;
  doubtfulTiles: boolean[];
}

export interface HistoryEntry {
  word: string | null;
  jamo: string;
  pattern: string;
  screenshot?: ScreenshotSource;
}

export interface SavedGame {
  n: number;
  k: number;
  history: HistoryEntry[];
}

export interface Suggestion {
  word: string;
  jamo: string;
  score: number;
}

/** KoreanWordle/Api.lean handleDecompose 응답 */
export interface DecomposeRes {
  error?: string;
  jamo: string;
  size: number;
}

export interface FindWordRes {
  word: string | null;
}

/** KoreanWordle/Api.lean handleSuggest 응답 */
export interface SuggestRes {
  error?: string;
  total: number;
  suggestions: Suggestion[];
}
