import { useExportPresetsStore, BUILT_IN_PRESETS } from "../src/store/exportPresetsStore";

describe("ExportPresetsStore", () => {
  beforeEach(() => {
    useExportPresetsStore.setState({ custom: [] });
  });

  it("returns built-in presets by default", () => {
    const presets = useExportPresetsStore.getState().getAllPresets();
    expect(presets.length).toBeGreaterThanOrEqual(BUILT_IN_PRESETS.length);
    expect(presets.some((p) => p.id === "youtube-1080p")).toBe(true);
  });

  it("adds and removes custom presets", () => {
    const store = useExportPresetsStore.getState();
    const id = store.addCustomPreset({
      name: "My Preset",
      resolution: "720p",
      codec: "hevc",
      bitrate: "12M",
    });

    const all = useExportPresetsStore.getState().getAllPresets();
    expect(all.some((p) => p.id === id && p.name === "My Preset")).toBe(true);

    useExportPresetsStore.getState().removeCustomPreset(id);
    expect(
      useExportPresetsStore.getState().getAllPresets().some((p) => p.id === id),
    ).toBe(false);
  });
});
