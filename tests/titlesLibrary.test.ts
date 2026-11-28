import {
  motionGraphicCategories,
  stockOverlayCategories,
} from "../src/components/TitlesLibrary";
import type { MotionGraphicTemplate, StockOverlay } from "../src/services/api";

function template(overrides: Partial<MotionGraphicTemplate>): MotionGraphicTemplate {
  return {
    id: "x",
    label: "X",
    description: "desc",
    category: "motion",
    defaultDuration: 4,
    defaultBackground: "#00ff00",
    blendMode: "normal",
    variables: [],
    ...overrides,
  };
}

describe("motionGraphicCategories", () => {
  it("groups built-in graphics under one heading", () => {
    const groups = motionGraphicCategories([
      template({ id: "lower-third", category: "motion" }),
      template({ id: "grain-overlay", category: "overlay" }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe("Motion Graphics (HyperFrames)");
    expect(groups[0].items.map((item) => item.id)).toEqual([
      "mg:lower-third",
      "mg:grain-overlay",
    ]);
  });

  it("keeps imported Resolve templates grouped by their category folder", () => {
    const groups = motionGraphicCategories([
      template({ id: "resolve:04-lower-third-01", category: "04. Lower Thirds" }),
      template({ id: "resolve:04-lower-third-02", category: "04. Lower Thirds" }),
      template({ id: "resolve:09-typewriter", category: "09. Clean Motion 2.0" }),
    ]);

    expect(groups.map((group) => group.label)).toEqual([
      "04. Lower Thirds",
      "09. Clean Motion 2.0",
    ]);
    expect(groups[0].items).toHaveLength(2);
    expect(groups[1].items[0].id).toBe("mg:resolve:09-typewriter");
  });

  it("passes the preview thumbnail through to the item", () => {
    const groups = motionGraphicCategories([
      template({
        id: "resolve:04-lower-third-01",
        category: "04. Lower Thirds",
        preview: "/resolve-previews/04-lower-third-01.png",
      }),
      template({ id: "lower-third", category: "motion" }),
    ]);

    expect(groups[0].items[0].thumbnail).toBe(
      "/resolve-previews/04-lower-third-01.png",
    );
    // Built-ins ship no preview, so the field stays undefined rather than "null".
    expect(groups[1].items[0].thumbnail).toBeUndefined();
  });

  it("mixes built-ins and imports without merging their headings", () => {
    const groups = motionGraphicCategories([
      template({ id: "title-card", category: "motion" }),
      template({ id: "resolve:04-lower-third-01", category: "04. Lower Thirds" }),
    ]);

    expect(groups.map((group) => group.label)).toEqual([
      "Motion Graphics (HyperFrames)",
      "04. Lower Thirds",
    ]);
  });

  it("returns no groups for no templates", () => {
    expect(motionGraphicCategories([])).toEqual([]);
  });
});

function overlay(overrides: Partial<StockOverlay>): StockOverlay {
  return {
    id: "x",
    label: "X",
    category: "Light",
    description: "desc",
    blendMode: "screen",
    duration: 1.5,
    ...overrides,
  };
}

describe("stockOverlayCategories", () => {
  it("groups bundled overlays by their backend category", () => {
    const groups = stockOverlayCategories([
      overlay({ id: "lightning_core", label: "Lightning Strike", category: "Energy" }),
      overlay({ id: "light_leak", label: "Light Leak", category: "Light" }),
      overlay({ id: "dust_motes", label: "Dust Motes", category: "Particles" }),
    ]);

    expect(groups.map((group) => group.label)).toEqual([
      "Stock — Energy",
      "Stock — Light",
      "Stock — Particles",
    ]);
    expect(groups[0].items[0].id).toBe("stock:lightning_core");
    expect(groups[1].items[0].description).toContain("1.5s");
  });

  it("keeps overlays that share a category together", () => {
    const groups = stockOverlayCategories([
      overlay({ id: "a", category: "Light" }),
      overlay({ id: "b", category: "Light" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toHaveLength(2);
  });

  it("returns nothing for no overlays", () => {
    expect(stockOverlayCategories([])).toEqual([]);
  });
});
