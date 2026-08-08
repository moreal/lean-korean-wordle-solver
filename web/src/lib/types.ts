export type Mark = "o" | "b" | "s";

export const CYCLE: Record<Mark, Mark> = { o: "b", b: "s", s: "o" };
export const MARK_LABEL: Record<Mark, string> = {
  o: "미포함",
  b: "포함, 다른 자리",
  s: "자리까지 일치",
};

export interface HistoryEntry {
  word: string;
  jamo: string;
  pattern: string;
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

/** KoreanWordle/Api.lean handleSuggest 응답 */
export interface SuggestRes {
  error?: string;
  total: number;
  suggestions: Suggestion[];
}
