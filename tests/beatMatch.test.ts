import { planBeatMatch, solveBeatGrid, type BeatPoint, type BoundaryInput } from "../src/lib/beatMatch";
import type { Clip } from "../src/types/project";

function beat(time: number, strength = 0.5): BeatPoint {
  return { time, strength };
}

function grid(...times: number[]): BeatPoint[] {
  return times.map((time) => beat(time));
}

function boundary(time: number, tolerance = 0.3): BoundaryInput {
  return { time, tolerance };
}

function clip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: "c1",
    assetId: "a1",
    startTime: 0,
    duration: 4,
    offset: 0,
    layer: 0,
    effects: [],
    opacity: 1,
    volume: 1,
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    keyframes: {},
    speed: 1,
    ...overrides,
  };
}

describe("solveBeatGrid", () => {
  it("matches each boundary to the nearest beat inside its tolerance", () => {
    const solution = solveBeatGrid([boundary(3.1), boundary(6.2)], grid(0, 3, 6, 9));
    expect(solution.matches.map((match) => match.to)).toEqual([3, 6]);
    expect(solution.matches.map((match) => match.shift)).toEqual([-0.1, -0.2]);
    expect(solution.unmatched).toHaveLength(0);
  });

  it("reports a boundary that has no beat in range", () => {
    const solution = solveBeatGrid([boundary(3.1)], grid(0, 1, 2));
    expect(solution.matches).toHaveLength(0);
    expect(solution.unmatched).toHaveLength(1);
    expect(solution.unmatched[0].reason).toContain("no beat within 0.30s");
  });

  it("never puts two cuts on one beat", () => {
    const solution = solveBeatGrid([boundary(1.9), boundary(2.1)], grid(2));
    expect(solution.matches).toHaveLength(1);
    expect(solution.unmatched).toHaveLength(1);
    // The first boundary keeps the beat; the second has nowhere legal to go.
    expect(solution.matches[0].index).toBe(0);
    expect(solution.unmatched[0].index).toBe(1);
  });

  it("prefers the stronger beat when distances are equal", () => {
    const beats = [beat(2.0, 0.2), beat(2.02, 1)];
    const solution = solveBeatGrid([boundary(2.01)], beats);
    expect(solution.matches[0].beatIndex).toBe(1);
    expect(solution.matches[0].beatStrength).toBe(1);
  });

  it("keeps assignments ordered when boundaries are close together", () => {
    const solution = solveBeatGrid([boundary(1.9), boundary(2.2)], grid(2, 2.5));
    expect(solution.matches).toHaveLength(2);
    expect(solution.matches[0].beatIndex).toBeLessThan(solution.matches[1].beatIndex);
  });

  it("has nothing to do without beats or boundaries", () => {
    expect(solveBeatGrid([], grid(1, 2)).matches).toHaveLength(0);
    const noBeats = solveBeatGrid([boundary(1)], []);
    expect(noBeats.unmatched[0].reason).toContain("no beats were detected");
  });

  it("summarises the movement", () => {
    // The second boundary needs a wider tolerance to reach the 6s beat.
    const solution = solveBeatGrid([boundary(3.1), boundary(6.4, 0.5)], grid(0, 3, 6, 9));
    expect(solution.unmatched).toHaveLength(0);
    expect(solution.averageShift).toBeCloseTo(0.25, 3);
    expect(solution.maxShift).toBeCloseTo(0.4, 3);
  });
});

describe("planBeatMatch", () => {
  const solution = (
    matches: Array<{ index: number; from: number; to: number; shift: number }>,
  ) => ({
    matches: matches.map((match, order) => ({
      ...match,
      beatIndex: order,
      beatStrength: 1,
    })),
    unmatched: [],
    averageShift: 0,
    maxShift: 0,
  });

  it("leaves a boundary alone when it is already on the beat", () => {
    const clips = [clip({ id: "a" })];
    const plan = planBeatMatch(clips, solution([{ index: 0, from: 4, to: 4.01, shift: 0.01 }]));
    expect(plan.aligned).toBe(1);
    expect(plan.actions[0].kind).toBe("aligned");
  });

  it("shortens a clip that runs past the beat", () => {
    const clips = [clip({ id: "a" })];
    const plan = planBeatMatch(clips, solution([{ index: 0, from: 4, to: 3.8, shift: -0.2 }]));
    expect(plan.actions[0]).toMatchObject({
      clipId: "a",
      kind: "trim_end",
      trimSeconds: 0.2,
    });
    expect(plan.trimmable).toBe(1);
  });

  it("extends a clip when the source has a handle", () => {
    const clips = [clip({ id: "a", duration: 4, offset: 1 })];
    const plan = planBeatMatch(
      clips,
      solution([{ index: 0, from: 4, to: 4.2, shift: 0.2 }]),
      { sourceDuration: () => 30 },
    );
    expect(plan.actions[0]).toMatchObject({ kind: "extend_end", trimSeconds: -0.2 });
  });

  it("reports a blocked extension instead of forcing one", () => {
    const clips = [clip({ id: "a", duration: 4, offset: 10 })];
    const plan = planBeatMatch(
      clips,
      solution([{ index: 0, from: 4, to: 4.2, shift: 0.2 }]),
      // Exactly consumed: no tail handle left.
      { sourceDuration: () => 14 },
    );
    expect(plan.blocked).toBe(1);
    expect(plan.actions[0].kind).toBe("manual");
    expect(plan.actions[0].reason).toContain("more source");
  });

  it("walks a cursor so clips stay adjacent after a trim", () => {
    const clips = [clip({ id: "a" }), clip({ id: "b", startTime: 4 })];
    const plan = planBeatMatch(
      clips,
      solution([
        { index: 0, from: 4, to: 3.8, shift: -0.2 },
        { index: 1, from: 8, to: 8, shift: 0 },
      ]),
      { sourceDuration: () => 30 },
    );

    expect(plan.actions[0]).toMatchObject({ clipId: "a", kind: "trim_end", trimSeconds: 0.2 });
    // B now has to grow by 0.2s to reach the same beat from the new cursor.
    expect(plan.actions[1]).toMatchObject({ clipId: "b", kind: "extend_end", trimSeconds: -0.2 });
  });

  it("never shrinks a clip below the minimum", () => {
    const clips = [clip({ id: "a", startTime: 0, duration: 4 })];
    const plan = planBeatMatch(
      clips,
      solution([{ index: 0, from: 4, to: 0.05, shift: -3.95 }]),
    );
    // Clamped to the 0.2s floor rather than a negative duration.
    expect(plan.actions[0].trimSeconds).toBeCloseTo(3.8, 5);
  });

  it("still emits target positions for clips with no match", () => {
    const clips = [clip({ id: "a" }), clip({ id: "b", startTime: 4 })];
    const plan = planBeatMatch(clips, solution([]));
    // Nothing to trim, but every clip reports where it belongs so the caller
    // can re-close gaps left by an earlier trim.
    expect(plan.actions.map((action) => action.kind)).toEqual(["aligned", "aligned"]);
    expect(plan.actions.map((action) => action.targetStart)).toEqual([0, 4]);
    expect(plan.aligned + plan.trimmable + plan.blocked).toBe(0);
  });
});

describe("beat plan target positions", () => {
  it("re-bases every later clip on the new cursor", () => {
    const clips = [
      clip({ id: "a", startTime: 0, duration: 3 }),
      clip({ id: "b", startTime: 3, duration: 3 }),
      clip({ id: "c", startTime: 6, duration: 3 }),
    ];
    const plan = planBeatMatch(clips, {
      matches: [
        { index: 0, from: 3, to: 2.8, shift: -0.2, beatIndex: 0, beatStrength: 1 },
        { index: 1, from: 6, to: 5.9, shift: -0.1, beatIndex: 1, beatStrength: 1 },
      ],
      unmatched: [],
      averageShift: 0.15,
      maxShift: 0.2,
    });

    // A shrinks by 0.2 and stays at 0; B follows it to 2.8; C follows B.
    expect(plan.actions[0]).toMatchObject({ targetStart: 0, targetDuration: 2.8 });
    expect(plan.actions[1]).toMatchObject({ targetStart: 2.8 });
    // B's extension is blocked (no source duration was supplied), so it keeps
    // its length and the cursor advances by that length: C lands at 5.8.
    expect(plan.actions[1]).toMatchObject({ kind: "manual" });
    // C has no match of its own but still has to move with the pack.
    expect(plan.actions[2]).toMatchObject({ kind: "aligned", targetStart: 5.8 });
  });
});
