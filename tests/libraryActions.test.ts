import {
  applyTemplate,
  buildEntranceKeyframes,
} from "../src/services/libraryActions";
import {
  TEMPLATE_CATALOG,
  findTemplate,
  type TemplateLayer,
} from "../src/lib/templatesCatalog";
import {
  DEFAULT_IMAGE_DURATION,
  insertImageOverlay,
  pickOverlayTrackId,
} from "../src/lib/timelinePlacement";
import type { Clip, MediaAsset, Track } from "../src/types/project";

function makeTrack(id: string, type: Track["type"]): Track {
  return { id, type, clips: [], volume: 1, visible: true, locked: false, muted: false, solo: false };
}

function makeContext() {
  const assets: MediaAsset[] = [];
  const clips: { trackId: string; clip: Omit<Clip, "id"> }[] = [];
  return {
    assets,
    clips,
    context: {
      timelineTracks: [makeTrack("v1", "video"), makeTrack("v2", "video"), makeTrack("a1", "audio")],
      playheadPosition: 4,
      addAsset: (asset: MediaAsset) => assets.push(asset),
      addClipToTrack: (trackId: string, clip: Omit<Clip, "id">) => clips.push({ trackId, clip }),
    },
  };
}

const baseLayer: TemplateLayer = {
  id: "title",
  label: "Title",
  defaultText: "Hello",
  start: 0,
  duration: 2,
  style: {
    fontSize: 48,
    fontWeight: "bold",
    color: "#fff",
    background: "transparent",
    position: "center",
  },
  animation: "fade",
};

describe("timelinePlacement.pickOverlayTrackId", () => {
  it("returns the highest video track", () => {
    expect(
      pickOverlayTrackId([makeTrack("v1", "video"), makeTrack("v2", "video"), makeTrack("a1", "audio")]),
    ).toBe("v2");
  });

  it("falls back to the only video track", () => {
    expect(pickOverlayTrackId([makeTrack("v1", "video"), makeTrack("a1", "audio")])).toBe("v1");
  });

  it("returns undefined when there is no video track", () => {
    expect(pickOverlayTrackId([makeTrack("a1", "audio")])).toBeUndefined();
  });
});

describe("insertImageOverlay", () => {
  it("adds an image asset and an overlay clip on the overlay track", () => {
    const { context, assets, clips } = makeContext();

    const result = insertImageOverlay(context, {
      path: "C:/stickers/star.png",
      name: "Star Sticker",
      duration: 3,
      scale: 0.4,
    });

    expect("error" in result).toBe(false);
    expect(assets).toHaveLength(1);
    expect(assets[0].type).toBe("image");
    expect(assets[0].duration).toBe(DEFAULT_IMAGE_DURATION);

    expect(clips).toHaveLength(1);
    expect(clips[0].trackId).toBe("v2");
    expect(clips[0].clip.startTime).toBe(4);
    expect(clips[0].clip.duration).toBe(3);
    expect(clips[0].clip.transform.scaleX).toBeCloseTo(0.4);
    expect(clips[0].clip.volume).toBe(0);
  });

  it("reports an error instead of creating a clip without a video track", () => {
    const { context, assets, clips } = makeContext();
    context.timelineTracks = [makeTrack("a1", "audio")];

    const result = insertImageOverlay(context, { path: "C:/x.png", name: "x" });

    expect("error" in result).toBe(true);
    expect(assets).toHaveLength(0);
    expect(clips).toHaveLength(0);
  });
});

describe("buildEntranceKeyframes", () => {
  it("creates a fade ramp for fade animations", () => {
    const keyframes = buildEntranceKeyframes(baseLayer);
    expect(keyframes.opacity).toHaveLength(2);
    expect(keyframes.opacity?.[0].value).toBe(0);
    expect(keyframes.opacity?.[1].value).toBe(1);
    expect(keyframes["transform.y"]).toBeUndefined();
  });

  it("adds a vertical slide for slide-up animations", () => {
    const keyframes = buildEntranceKeyframes({ ...baseLayer, animation: "slide-up" });
    expect(keyframes["transform.y"]?.[0].value).toBe(40);
    expect(keyframes["transform.y"]?.[1].value).toBe(0);
  });

  it("scales in for zoom animations", () => {
    const keyframes = buildEntranceKeyframes({ ...baseLayer, animation: "zoom" });
    expect(keyframes["transform.scaleX"]?.[0].value).toBeCloseTo(0.8);
    expect(keyframes["transform.scaleY"]?.[1].value).toBe(1);
  });

  it("returns no keyframes when the animation is none", () => {
    expect(buildEntranceKeyframes({ ...baseLayer, animation: "none" })).toEqual({});
  });

  it("keeps the entrance inside short clips", () => {
    const keyframes = buildEntranceKeyframes({ ...baseLayer, duration: 0.2, animation: "fade" });
    expect(keyframes.opacity?.[1].time).toBeLessThanOrEqual(0.2);
  });
});

describe("applyTemplate", () => {
  it("materialises every layer as a text clip offset from the playhead", () => {
    const { context, assets, clips } = makeContext();
    const template = findTemplate("logo-reveal");
    expect(template).toBeDefined();

    const result = applyTemplate(context, template!, { title: "ACME" });

    expect("error" in result).toBe(false);
    expect(assets).toHaveLength(template!.layers.length);
    expect(clips).toHaveLength(template!.layers.length);
    expect(clips.every((entry) => entry.trackId === "v2")).toBe(true);
    // First layer starts at the playhead, second is offset by its start time.
    expect(clips[0].clip.startTime).toBe(4);
    expect(clips[1].clip.startTime).toBeCloseTo(4 + template!.layers[1].start);
    expect(assets[0].type).toBe("text");
    expect(assets[0].name).toBe("ACME");
    // Templates are silent overlays with a text-overlay effect.
    expect(clips[0].clip.volume).toBe(0);
    expect(clips[0].clip.effects[0].id).toBe("text-overlay");
  });

  it("skips layers whose text is blank", () => {
    const { context, clips } = makeContext();
    const template = findTemplate("name-strap")!;
    applyTemplate(context, template, { name: "Ada", role: "   " });
    expect(clips).toHaveLength(1);
  });

  it("errors without a video track", () => {
    const { context } = makeContext();
    context.timelineTracks = [makeTrack("a1", "audio")];
    const result = applyTemplate(context, TEMPLATE_CATALOG[0]);
    expect("error" in result).toBe(true);
  });
});

describe("template catalog", () => {
  it("has unique ids and non-empty layers", () => {
    const ids = TEMPLATE_CATALOG.map((template) => template.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const template of TEMPLATE_CATALOG) {
      expect(template.layers.length).toBeGreaterThan(0);
      for (const layer of template.layers) {
        expect(layer.duration).toBeGreaterThan(0);
        expect(layer.start).toBeGreaterThanOrEqual(0);
        expect(layer.defaultText.length).toBeGreaterThan(0);
      }
    }
  });

  it("keeps every layer inside the template duration", () => {
    for (const template of TEMPLATE_CATALOG) {
      for (const layer of template.layers) {
        expect(layer.start + layer.duration).toBeLessThanOrEqual(template.duration + 0.001);
      }
    }
  });
});
