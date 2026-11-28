import {
  clearDismissals,
  dismissedCandidateIds,
  dismissCandidate,
  filterDismissed,
  isCandidateDismissed,
  isLearningEnabled,
  restoreCandidate,
  setLearningEnabled,
} from "../src/lib/memoryCandidates";
import type { MemoryCandidate } from "../src/services/api";

function candidate(id: string, count = 3): MemoryCandidate {
  return {
    id,
    category: "preference",
    key: "editing.transitions",
    value: "Prefer hard cuts.",
    context: `You reverted transitions ${count} times.`,
    count,
    confidence: Math.min(1, count / 5),
    eventIds: ["e1"],
    tools: ["add_transition"],
  };
}

describe("learning toggle", () => {
  beforeEach(() => localStorage.clear());

  it("is on by default", () => {
    expect(isLearningEnabled()).toBe(true);
  });

  it("persists the opt-out", () => {
    setLearningEnabled(false);
    expect(isLearningEnabled()).toBe(false);
    setLearningEnabled(true);
    expect(isLearningEnabled()).toBe(true);
  });

  it("treats a corrupt value as enabled", () => {
    localStorage.setItem("clipper-learn-from-edits", "yes-please");
    expect(isLearningEnabled()).toBe(true);
  });
});

describe("candidate dismissals", () => {
  beforeEach(() => localStorage.clear());

  it("remembers a dismissal and hides the candidate", () => {
    expect(isCandidateDismissed("reversal:transitions")).toBe(false);
    dismissCandidate("reversal:transitions");
    expect(isCandidateDismissed("reversal:transitions")).toBe(true);

    const kept = filterDismissed([
      candidate("reversal:transitions"),
      candidate("reversal:splits"),
    ]);
    expect(kept.map((entry) => entry.id)).toEqual(["reversal:splits"]);
  });

  it("does not store duplicates", () => {
    dismissCandidate("reversal:transitions");
    dismissCandidate("reversal:transitions");
    expect(dismissedCandidateIds()).toEqual(["reversal:transitions"]);
  });

  it("can restore a dismissal", () => {
    dismissCandidate("reversal:transitions");
    restoreCandidate("reversal:transitions");
    expect(isCandidateDismissed("reversal:transitions")).toBe(false);
  });

  it("survives a corrupt store", () => {
    localStorage.setItem("clipper-memory-candidates-dismissed", "{not json");
    expect(dismissedCandidateIds()).toEqual([]);
    dismissCandidate("reversal:grade");
    expect(dismissedCandidateIds()).toEqual(["reversal:grade"]);
  });

  it("clears every dismissal", () => {
    dismissCandidate("a");
    dismissCandidate("b");
    clearDismissals();
    expect(dismissedCandidateIds()).toEqual([]);
  });
});
