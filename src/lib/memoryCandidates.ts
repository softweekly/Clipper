import type { MemoryCandidate } from "../services/api";

/**
 * Local state for reversal-derived memory candidates.
 *
 * Dismissals live in localStorage (not in Director memory) because they are a UI
 * decision — "stop showing me this" — not a fact the model should reason about.
 * A dismissal survives new evidence: the candidate id is stable per pattern.
 */

const DISMISSED_KEY = "clipper-memory-candidates-dismissed";
const LEARNING_KEY = "clipper-learn-from-edits";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable (private mode, quota): the feature degrades to
    // "ask again next time", never to a crash.
  }
}

/** Whether the app should learn from the edit log at all (default: yes). */
export function isLearningEnabled(): boolean {
  try {
    const raw = localStorage.getItem(LEARNING_KEY);
    if (raw === null) return true;
    // Only an explicit opt-out disables learning; a corrupt value keeps the
    // default rather than silently switching the feature off.
    return raw !== "0" && raw !== "false";
  } catch {
    return true;
  }
}

export function setLearningEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(LEARNING_KEY, enabled ? "1" : "0");
  } catch {
    // ignore
  }
}

/** Ids the user has dismissed. */
export function dismissedCandidateIds(): string[] {
  const ids = readJson<unknown>(DISMISSED_KEY, []);
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

export function isCandidateDismissed(id: string): boolean {
  return dismissedCandidateIds().includes(id);
}

/** Remember that a candidate should not be shown again. */
export function dismissCandidate(id: string): void {
  const ids = dismissedCandidateIds();
  if (ids.includes(id)) return;
  writeJson(DISMISSED_KEY, [...ids, id]);
}

/** Add a dismissal back (used when the user undoes a dismissal). */
export function restoreCandidate(id: string): void {
  writeJson(
    DISMISSED_KEY,
    dismissedCandidateIds().filter((candidate) => candidate !== id),
  );
}

/** Candidates that have not been dismissed. */
export function filterDismissed(candidates: MemoryCandidate[]): MemoryCandidate[] {
  const dismissed = new Set(dismissedCandidateIds());
  return candidates.filter((candidate) => !dismissed.has(candidate.id));
}

/** Reset all dismissals (tests and a "show them again" affordance). */
export function clearDismissals(): void {
  writeJson(DISMISSED_KEY, []);
}
