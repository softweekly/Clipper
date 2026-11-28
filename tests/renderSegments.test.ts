import {
  adjustKeyframes,
  buildAudioMixClips,
  buildRenderSegments,
  effectsToFfmpegFilter,
  getBlendMode,
  layerSetsEqual,
  mergeIdenticalSegments,
} from "../src/lib/renderSegments";
import type { MediaAsset, Track, Transition } from "../src/types/project";
import type { RenderLayer, RenderSegment } from "../src/services/api";

function videoTrack(id: string, clips: Partial<Track["clips"][number]>[] = []): Track {
  return {
    id,
    type: "video",
    volume: 1,
    visible: true,
    locked: false,
    muted: false,
    solo: false,
    clips: clips.map((clip, index) => ({
      id: `${id}-clip-${index}`,
      assetId: "asset-1",
      startTime: 0,
      duration: 2,
      offset: 0,
      layer: 0,
      effects: [],
      opacity: 1,
      volume: 1,
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      keyframes: {},
      speed: 1,
      ...clip,
    })),
  };
}

const asset: MediaAsset = {
  id: "asset-1",
  path: "C:/media/clip.mp4",
  name: "clip.mp4",
  duration: 10,
  type: "video",
  resolution: { width: 3840, height: 2160 },
};

describe("buildRenderSegments — single track", () => {
  it("creates one segment per clip with offsets and durations", () => {
    const segments = buildRenderSegments(
      [videoTrack("v1", [
        { id: "a", startTime: 0, duration: 2, offset: 1 },
        { id: "b", startTime: 2, duration: 3, offset: 0.5 },
      ])],
      [asset],
      [],
    );

    expect(segments).toHaveLength(2);
    expect(segments[0].duration).toBe(2);
    expect(segments[0].layers?.[0].offset).toBe(1);
    expect(segments[1].duration).toBe(3);
    expect(segments[1].layers?.[0].offset).toBe(0.5);
  });

  it("skips clips whose asset is missing or has no path", () => {
    const segments = buildRenderSegments(
      [videoTrack("v1", [{ id: "a" }, { id: "b", assetId: "ghost" }])],
      [asset],
      [],
    );
    expect(segments).toHaveLength(1);
  });

  it("scales the source duration by the clip speed", () => {
    const segments = buildRenderSegments(
      [videoTrack("v1", [{ id: "a", duration: 2, speed: 2 }])],
      [asset],
      [],
    );
    expect(segments[0].layers?.[0].speed).toBe(2);
    expect(segments[0].layers?.[0].duration).toBe(4);
  });

  it("maps audio effects and blend modes onto the layer", () => {
    const segments = buildRenderSegments(
      [videoTrack("v1", [{
        id: "a",
        effects: [
          { id: "audio-normalize", type: "audio_filter", params: {}, enabled: true },
          { id: "audio-noise-reduction", type: "audio_filter", params: {}, enabled: true },
          { id: "blend-mode", type: "transform", params: { value: "screen" }, enabled: true },
        ],
      }])],
      [asset],
      [],
    );

    const layer = segments[0].layers?.[0];
    expect(layer?.audioFilter).toContain("loudnorm");
    expect(layer?.audioFilter).toContain("afftdn");
    expect(layer?.blendMode).toBe("screen");
  });
});

describe("buildRenderSegments — multi-track", () => {
  it("splits overlapping tracks into interval segments with one layer per track", () => {
    const segments = buildRenderSegments(
      [
        videoTrack("v1", [{ id: "base", startTime: 0, duration: 4 }]),
        videoTrack("v2", [{ id: "overlay", startTime: 1, duration: 2 }]),
      ],
      [asset],
      [],
    );

    // Boundaries at 0, 1, 3, 4 produce three intervals.
    expect(segments).toHaveLength(3);
    expect(segments[0].duration).toBe(1);
    expect(segments[0].layers).toHaveLength(1);
    expect(segments[1].duration).toBe(2);
    expect(segments[1].layers).toHaveLength(2);
    expect(segments[2].duration).toBe(1);
    expect(segments[2].layers).toHaveLength(1);
    // The overlay layer is sliced from the start of its own source.
    expect(segments[1].layers?.[1].offset).toBe(0);
    expect(segments[1].layers?.[1].path).toBe(asset.path);
  });

  it("merges adjacent intervals that resolve to identical layers", () => {
    const segments = buildRenderSegments(
      [
        videoTrack("v1", [{ id: "base", startTime: 0, duration: 4 }]),
        videoTrack("v2", [
          { id: "o1", startTime: 1, duration: 1, offset: 1 },
          { id: "o2", startTime: 2, duration: 1, offset: 2 },
        ]),
      ],
      [asset],
      [],
    );

    // Intervals 0-1 (1 layer), 1-2, 2-3 (2 layers each, different offsets), 3-4.
    expect(segments).toHaveLength(4);
    expect(segments[1].duration).toBe(1);
    expect(segments[2].duration).toBe(1);
  });

  it("attaches transition metadata to the layer that ends at a boundary", () => {
    const transitions: Transition[] = [
      {
        id: "t1",
        trackId: "v1",
        fromClipId: "v1-clip-0",
        toClipId: "v1-clip-1",
        type: "dissolve",
        duration: 1,
      },
    ];

    const segments = buildRenderSegments(
      [
        videoTrack("v1", [
          { id: "v1-clip-0", startTime: 0, duration: 2 },
          { id: "v1-clip-1", startTime: 2, duration: 2 },
        ]),
        videoTrack("v2", [{ id: "overlay", startTime: 0, duration: 4 }]),
      ],
      [asset],
      transitions,
    );

    const withTransition = segments.filter((segment) =>
      segment.layers?.some((layer) => layer.transition),
    );
    expect(withTransition.length).toBeGreaterThan(0);
    expect(withTransition[0].layers?.find((layer) => layer.transition)?.transition?.type).toBe(
      "dissolve",
    );
  });
});

describe("mergeIdenticalSegments / layerSetsEqual", () => {
  const layer = (path: string): RenderLayer => ({ path, offset: 0, duration: 1 });

  it("merges consecutive segments with identical layers", () => {
    const merged = mergeIdenticalSegments([
      { duration: 1, layers: [layer("a")] },
      { duration: 2, layers: [layer("a")] },
      { duration: 1, layers: [layer("b")] },
    ]);

    expect(merged).toHaveLength(2);
    expect(merged[0].duration).toBe(3);
    expect(merged[1].layers?.[0].path).toBe("b");
  });

  it("detects layer differences that matter for rendering", () => {
    expect(layerSetsEqual([layer("a")], [layer("a")])).toBe(true);
    expect(layerSetsEqual([layer("a")], [layer("b")])).toBe(false);
    expect(layerSetsEqual([layer("a")], [{ ...layer("a"), offset: 0.5 }])).toBe(false);
    expect(layerSetsEqual([layer("a")], [{ ...layer("a"), opacity: 0.5 }])).toBe(false);
    expect(layerSetsEqual([], [])).toBe(true);
    expect(layerSetsEqual(undefined, [])).toBe(false);
  });
});

describe("effectsToFfmpegFilter", () => {
  it("translates colour effects to FFmpeg filters", () => {
    const filter = effectsToFfmpegFilter([
      { id: "brightness", type: "color", params: { value: 120 }, enabled: true },
      { id: "contrast", type: "color", params: { value: 90 }, enabled: true },
      { id: "saturate", type: "color", params: { value: 50 }, enabled: true },
    ]);

    expect(filter).toContain("eq=brightness=0.2");
    expect(filter).toContain("eq=contrast=0.9");
    expect(filter).toContain("eq=saturation=0.5");
  });

  it("ignores disabled effects", () => {
    const filter = effectsToFfmpegFilter([
      { id: "blur", type: "color", params: { value: 4 }, enabled: false },
    ]);
    expect(filter).toBeUndefined();
  });

  it("builds a chroma key filter with colour and thresholds", () => {
    const filter = effectsToFfmpegFilter([
      {
        id: "chroma-key",
        type: "color",
        params: { color: "#00ff00", similarity: 0.2, blend: 0.05 },
        enabled: true,
      },
    ]);
    expect(filter).toBe("chromakey=color=0x00ff00:similarity=0.20:blend=0.05");
  });

  it("escapes quotes and drive colons in LUT paths", () => {
    const filter = effectsToFfmpegFilter([
      { id: "lut", type: "lut", params: { value: "C:/it's a lut.cube" }, enabled: true },
    ]);
    expect(filter).toContain("lut3d=file='C\\:/it\\'s a lut.cube'");
  });

  it("blends the LUT with the original at partial strength", () => {
    const filter = effectsToFfmpegFilter([
      {
        id: "lut",
        type: "lut",
        params: { value: "C:/looks/film.cube", strength: 0.5 },
        enabled: true,
      },
    ]);
    expect(filter).toContain("lut3d=file='C\\:/looks/film.cube'");
    expect(filter).toContain("blend=all_mode=normal:all_opacity=0.500");
    expect(filter).toContain("split=2");
  });

  it("normalises Windows backslashes in LUT paths", () => {
    const filter = effectsToFfmpegFilter([
      { id: "lut", type: "lut", params: { value: "C:\\looks\\film.cube" }, enabled: true },
    ]);
    expect(filter).toContain("lut3d=file='C\\:/looks/film.cube'");
  });
});

describe("getBlendMode", () => {
  it("returns the configured blend mode or normal", () => {
    expect(getBlendMode([])).toBe("normal");
    expect(
      getBlendMode([
        { id: "blend-mode", type: "transform", params: { value: "multiply" }, enabled: true },
      ]),
    ).toBe("multiply");
  });
});

describe("adjustKeyframes", () => {
  it("shifts keyframes into layer-local time and clamps to the layer", () => {
    const adjusted = adjustKeyframes(
      [
        { time: 1, value: 0.2, interpolation: "linear" },
        { time: 3, value: 0.8, interpolation: "linear" },
        { time: 9, value: 1, interpolation: "linear" },
      ],
      0,
      1,
      3,
    );

    // layerOffset 1 shifts every keyframe back by one second, and the keyframe
    // at t=9 falls outside the 3s layer window.
    expect(adjusted).toHaveLength(2);
    expect(adjusted?.[0].time).toBe(0);
    expect(adjusted?.[1].time).toBe(2);
  });

  it("returns undefined when there are no keyframes", () => {
    expect(adjustKeyframes(undefined, 0, 0, 2)).toBeUndefined();
    expect(adjustKeyframes([], 0, 0, 2)).toBeUndefined();
  });
});

describe("buildRenderSegments — still-image overlays", () => {
  it("includes image assets as layers so stickers export", () => {
    const imageAsset: MediaAsset = {
      id: "sticker",
      path: "C:/stickers/star.png",
      name: "Star Sticker",
      duration: 3,
      type: "image",
    };

    const segments: RenderSegment[] = buildRenderSegments(
      [
        videoTrack("v1", [{ id: "base", startTime: 0, duration: 3 }]),
        videoTrack("v2", [{ id: "sticker", assetId: "sticker", startTime: 0, duration: 3 }]),
      ],
      [asset, imageAsset],
      [],
    );

    expect(segments).toHaveLength(1);
    expect(segments[0].layers).toHaveLength(2);
    expect(segments[0].layers?.[1].path).toBe("C:/stickers/star.png");
  });
});

describe("buildAudioMixClips", () => {
  const audioAsset: MediaAsset = {
    id: "music",
    path: "C:/media/bed.mp3",
    name: "bed.mp3",
    duration: 60,
    type: "audio",
  };

  function audioTrack(clips: Partial<Track["clips"][number]>[] = [], extra: Partial<Track> = {}): Track {
    return {
      ...videoTrack("a1", []),
      type: "audio",
      clips: clips.map((clip, index) => ({
        id: `a1-clip-${index}`,
        assetId: "music",
        startTime: 0,
        duration: 10,
        offset: 0,
        layer: 0,
        effects: [],
        opacity: 1,
        volume: 1,
        transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
        keyframes: {},
        speed: 1,
        ...clip,
      })),
      ...extra,
    };
  }

  it("collects audio-track clips with their timing and volume", () => {
    const clips = buildAudioMixClips(
      [
        audioTrack(
          [{ startTime: 2, duration: 8, offset: 1.5, volume: 0.5, speed: 1.25 }],
          { volume: 0.8 },
        ),
      ],
      [audioAsset],
    );

    expect(clips).toHaveLength(1);
    expect(clips[0]).toMatchObject({
      path: "C:/media/bed.mp3",
      start: 2,
      duration: 8,
      offset: 1.5,
      speed: 1.25,
    });
    // Clip volume is scaled by the track fader.
    expect(clips[0].volume).toBeCloseTo(0.4, 5);
  });

  it("ignores video tracks, stills, titles and muted tracks", () => {
    const clips = buildAudioMixClips(
      [
        videoTrack("v1", [{ startTime: 0, duration: 5 }]),
        audioTrack([{ startTime: 0, duration: 5 }], { muted: true }),
      ],
      [audioAsset],
    );
    expect(clips).toEqual([]);

    const imageOnly = buildAudioMixClips(
      [audioTrack([{ assetId: "image-1", startTime: 0, duration: 5 }])],
      [{ id: "image-1", path: "C:/a.png", name: "a.png", duration: 5, type: "image" }],
    );
    expect(imageOnly).toEqual([]);
  });

  it("honours solo on any track", () => {
    const soloed = audioTrack([{ startTime: 0, duration: 5 }], { id: "a1", solo: true });
    const other = audioTrack([{ startTime: 0, duration: 5 }], { id: "a2" });
    const clips = buildAudioMixClips([soloed, other], [audioAsset]);
    expect(clips).toHaveLength(1);

    // A soloed video track silences non-soloed audio tracks too.
    const withVideoSolo = buildAudioMixClips(
      [{ ...videoTrack("v1", [{ startTime: 0, duration: 5 }]), solo: true }, other],
      [audioAsset],
    );
    expect(withVideoSolo).toEqual([]);
  });

  it("carries volume keyframes and sorts by start time", () => {
    const keyframes = [
      { time: 0, value: 0, interpolation: "linear" as const },
      { time: 1, value: 1, interpolation: "linear" as const },
    ];
    const clips = buildAudioMixClips(
      [
        audioTrack([
          { id: "late", startTime: 9, duration: 2, keyframes: { volume: keyframes } },
          { id: "early", startTime: 0, duration: 2 },
        ]),
      ],
      [audioAsset],
    );

    expect(clips.map((clip) => clip.start)).toEqual([0, 9]);
    expect(clips[1].volumeKeyframes).toEqual(keyframes);
  });

  it("skips clips whose asset is missing or has no path", () => {
    const clips = buildAudioMixClips([audioTrack([{ assetId: "ghost" }])], [audioAsset]);
    expect(clips).toEqual([]);
  });
});
