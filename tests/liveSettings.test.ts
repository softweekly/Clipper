import {
  DEFAULT_LIVE_PREFERENCES,
  loadLivePreferences,
  needsChromaKey,
  normalizePreferences,
  saveLivePreferences,
} from "../src/lib/liveSettings";

describe("normalizePreferences", () => {
  it("returns the defaults for missing input", () => {
    expect(normalizePreferences(undefined)).toEqual(DEFAULT_LIVE_PREFERENCES);
    expect(normalizePreferences(null)).toEqual(DEFAULT_LIVE_PREFERENCES);
    expect(normalizePreferences({})).toEqual(DEFAULT_LIVE_PREFERENCES);
  });

  it("clamps out-of-range numbers", () => {
    const normalized = normalizePreferences({
      smoothing: 500,
      lowLight: -20,
      blurStrength: 999,
    });
    expect(normalized.smoothing).toBe(95);
    expect(normalized.lowLight).toBe(0);
    expect(normalized.blurStrength).toBe(40);
  });

  it("rejects an unknown backdrop", () => {
    expect(normalizePreferences({ backdrop: "magic" }).backdrop).toBe("green");
    expect(normalizePreferences({ backdrop: "blur" }).backdrop).toBe("blur");
  });

  it("falls back to defaults when numbers are not numbers", () => {
    const normalized = normalizePreferences({ smoothing: "abc", lowLight: null });
    expect(normalized.smoothing).toBe(DEFAULT_LIVE_PREFERENCES.smoothing);
    expect(normalized.lowLight).toBe(DEFAULT_LIVE_PREFERENCES.lowLight);
  });

  it("keeps valid stored values", () => {
    const normalized = normalizePreferences({
      smoothing: 60,
      lowLight: 25,
      backdrop: "blur",
      blurStrength: 20,
    });
    expect(normalized).toEqual({
      smoothing: 60,
      lowLight: 25,
      backdrop: "blur",
      blurStrength: 20,
    });
  });
});

describe("persistence", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("returns defaults when nothing is stored", () => {
    expect(loadLivePreferences()).toEqual(DEFAULT_LIVE_PREFERENCES);
  });

  it("round-trips saved settings", () => {
    saveLivePreferences({
      smoothing: 50,
      lowLight: 30,
      backdrop: "blur",
      blurStrength: 18,
    });
    expect(loadLivePreferences()).toEqual({
      smoothing: 50,
      lowLight: 30,
      backdrop: "blur",
      blurStrength: 18,
    });
  });

  it("normalises what it writes", () => {
    saveLivePreferences({
      smoothing: 400,
      lowLight: -5,
      backdrop: "green",
      blurStrength: 500,
    });
    const stored = JSON.parse(localStorage.getItem("clipper-live-matte") ?? "{}");
    expect(stored.smoothing).toBe(95);
    expect(stored.lowLight).toBe(0);
    expect(stored.blurStrength).toBe(40);
  });

  it("survives corrupt storage", () => {
    localStorage.setItem("clipper-live-matte", "{not json");
    expect(loadLivePreferences()).toEqual(DEFAULT_LIVE_PREFERENCES);
  });
});

describe("needsChromaKey", () => {
  it("keys the green backdrop and not the blurred one", () => {
    expect(needsChromaKey("green")).toBe(true);
    expect(needsChromaKey("blur")).toBe(false);
  });
});
