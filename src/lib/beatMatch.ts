import type { Clip } from "../types/project";

export interface BeatPoint {
  time: number;
  strength: number;
}

export interface BoundaryInput {
  time: number;
  tolerance: number;
}

export interface BoundaryMatch {
  index: number;
  from: number;
  to: number;
  shift: number;
  beatIndex: number;
  beatStrength: number;
}

export interface BeatGridSolution {
  matches: BoundaryMatch[];
  unmatched: Array<{ index: number; time: number; reason: string }>;
  averageShift: number;
  maxShift: number;
}

export interface SolveOptions {
  alignedSeconds?: number;
}

const EPS = 1e-6;

export function solveBeatGrid(
  boundaries: BoundaryInput[],
  beats: BeatPoint[],
  _options: SolveOptions = {},
): BeatGridSolution {
  const grid = [...beats].sort((a, b) => a.time - b.time);
  const empty = (reason: string): BeatGridSolution => ({
    matches: [],
    unmatched: boundaries.map((boundary, index) => ({
      index,
      time: boundary.time,
      reason,
    })),
    averageShift: 0,
    maxShift: 0,
  });

  if (boundaries.length === 0) return empty("no cut boundaries");
  if (grid.length === 0) return empty("no beats were detected");

  const n = boundaries.length;
  const m = grid.length;
  const UNMATCHED_PENALTY = 0.5;

  const cost = (i: number, j: number): number => {
    const distance = grid[j].time - boundaries[i].time;
    const strength = Math.min(1, Math.max(0, grid[j].strength));
    return distance * distance - 0.002 * strength;
  };

  const allowed: boolean[][] = boundaries.map((boundary) =>
    grid.map((beat) => Math.abs(beat.time - boundary.time) <= boundary.tolerance + EPS),
  );

  const dp: number[][] = Array.from({ length: n }, () =>
    new Array<number>(m + 1).fill(Number.POSITIVE_INFINITY),
  );
  const back: number[][] = Array.from({ length: n }, () =>
    new Array<number>(m + 1).fill(-1),
  );

  for (let i = 0; i < n; i += 1) {
    const prefixBest = new Array<number>(m + 1).fill(Number.POSITIVE_INFINITY);
    const prefixAt = new Array<number>(m + 1).fill(-1);
    if (i > 0) {
      let best = Number.POSITIVE_INFINITY;
      let at = -1;
      for (let k = 0; k < m; k += 1) {
        if (dp[i - 1][k] < best) {
          best = dp[i - 1][k];
          at = k;
        }
        prefixBest[k + 1] = best;
        prefixAt[k + 1] = at;
      }
    }

    for (let j = 0; j < m; j += 1) {
      if (!allowed[i][j]) continue;
      let previous = 0;
      let previousAt = -1;
      if (i > 0) {
        previous = prefixBest[j];
        previousAt = prefixAt[j];
        if (dp[i - 1][m] < previous) {
          previous = dp[i - 1][m];
          previousAt = m;
        }
        if (!Number.isFinite(previous)) continue;
      }
      dp[i][j] = previous + cost(i, j);
      back[i][j] = previousAt;
    }

    let carry = 0;
    let carryAt = -1;
    if (i > 0) {
      let bestPrev = dp[i - 1][m];
      let bestPrevAt = m;
      for (let k = 0; k < m; k += 1) {
        if (dp[i - 1][k] < bestPrev) {
          bestPrev = dp[i - 1][k];
          bestPrevAt = k;
        }
      }
      if (!Number.isFinite(bestPrev)) continue;
      carry = bestPrev;
      carryAt = bestPrevAt;
    }
    dp[i][m] = carry + UNMATCHED_PENALTY;
    back[i][m] = carryAt;
  }

  let endState = m;
  let endCost = dp[n - 1][m];
  for (let j = 0; j < m; j += 1) {
    if (dp[n - 1][j] < endCost) {
      endCost = dp[n - 1][j];
      endState = j;
    }
  }
  if (!Number.isFinite(endCost)) return empty("no ordered assignment was possible");

  const chosen = new Array<number>(n).fill(m);
  chosen[n - 1] = endState;
  for (let i = n - 1; i > 0; i -= 1) {
    chosen[i - 1] = back[i][chosen[i]];
  }

  const matches: BoundaryMatch[] = [];
  const unmatched: BeatGridSolution["unmatched"] = [];
  let totalShift = 0;
  let maxShift = 0;

  for (let i = 0; i < n; i += 1) {
    const j = chosen[i];
    const boundary = boundaries[i];
    if (j < 0 || j >= m) {
      unmatched.push({
        index: i,
        time: boundary.time,
        reason:
          allowed[i].some(Boolean)
            ? "no free beat left in order for this cut"
            : `no beat within ${boundary.tolerance.toFixed(2)}s`,
      });
      continue;
    }
    const shift = grid[j].time - boundary.time;
    totalShift += Math.abs(shift);
    maxShift = Math.max(maxShift, Math.abs(shift));
    matches.push({
      index: i,
      from: boundary.time,
      to: grid[j].time,
      shift: Math.round(shift * 1000) / 1000,
      beatIndex: j,
      beatStrength: Math.round(Math.min(1, Math.max(0, grid[j].strength)) * 100) / 100,
    });
  }

  return {
    matches,
    unmatched,
    averageShift:
      matches.length > 0 ? Math.round((totalShift / matches.length) * 1000) / 1000 : 0,
    maxShift: Math.round(maxShift * 1000) / 1000,
  };
}

export type BeatActionKind = "aligned" | "trim_end" | "extend_end" | "manual";

export interface BeatAction {
  clipId: string;
  boundaryIndex: number;
  kind: BeatActionKind;
  shift: number;
  trimSeconds: number;
  targetStart: number;
  targetDuration: number;
  reason?: string;
}

export interface BeatPlan {
  actions: BeatAction[];
  aligned: number;
  trimmable: number;
  blocked: number;
}

function tailHandle(clip: Clip, sourceDuration: number | undefined): number {
  if (!sourceDuration || sourceDuration <= 0) return 0;
  const speed = clip.speed ?? 1;
  const consumed = clip.offset + clip.duration * speed;
  return Math.max(0, sourceDuration - consumed);
}

export function planBeatMatch(
  clips: Clip[],
  solution: BeatGridSolution,
  options: {
    sourceDuration?: (assetId: string) => number | undefined;
    alignedSeconds?: number;
    minClipSeconds?: number;
  } = {},
): BeatPlan {
  const alignedSeconds = options.alignedSeconds ?? 1 / 30;
  const minClip = options.minClipSeconds ?? 0.2;
  const ordered = [...clips].sort((a, b) => a.startTime - b.startTime);
  const actions: BeatAction[] = [];
  let aligned = 0;
  let trimmable = 0;
  let blocked = 0;

  let cursor = ordered.length > 0 ? ordered[0].startTime : 0;
  for (let index = 0; index < ordered.length; index += 1) {
    const clip = ordered[index];
    const match = solution.matches.find((entry) => entry.index === index);
    const duration = clip.duration;

    if (!match) {
      actions.push({
        clipId: clip.id,
        boundaryIndex: index,
        kind: "aligned",
        shift: 0,
        trimSeconds: 0,
        targetStart: cursor,
        targetDuration: duration,
      });
      cursor += duration;
      continue;
    }

    const desiredEnd = Math.max(cursor + minClip, match.to);
    const newDuration = desiredEnd - cursor;
    const delta = newDuration - duration;

    if (Math.abs(delta) <= alignedSeconds) {
      aligned += 1;
      actions.push({
        clipId: clip.id,
        boundaryIndex: index,
        kind: "aligned",
        shift: match.shift,
        trimSeconds: 0,
        targetStart: cursor,
        targetDuration: duration,
      });
      cursor += duration;
      continue;
    }

    if (delta < 0) {
      trimmable += 1;
      actions.push({
        clipId: clip.id,
        boundaryIndex: index,
        kind: "trim_end",
        shift: match.shift,
        trimSeconds: Math.round(-delta * 1000) / 1000,
        targetStart: cursor,
        targetDuration: Math.round(newDuration * 1000) / 1000,
      });
      cursor = desiredEnd;
      continue;
    }

    const handle = tailHandle(clip, options.sourceDuration?.(clip.assetId));
    if (handle >= delta - EPS) {
      trimmable += 1;
      actions.push({
        clipId: clip.id,
        boundaryIndex: index,
        kind: "extend_end",
        shift: match.shift,
        trimSeconds: -Math.round(delta * 1000) / 1000,
        targetStart: cursor,
        targetDuration: Math.round(newDuration * 1000) / 1000,
      });
      cursor = desiredEnd;
      continue;
    }

    blocked += 1;
    actions.push({
      clipId: clip.id,
      boundaryIndex: index,
      kind: "manual",
      shift: match.shift,
      trimSeconds: 0,
      targetStart: cursor,
      targetDuration: duration,
      reason: `needs ${delta.toFixed(2)}s more source at the end of this clip (only ${handle.toFixed(2)}s left)`,
    });
    cursor += duration;
  }

  return { actions, aligned, trimmable, blocked };
}
