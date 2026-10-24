// Smoke test to ensure the API surface renders consistently.
import { api } from "../src/services/api";

describe("API surface", () => {
  it("exports expected methods", () => {
    expect(typeof api.chatWithAi).toBe("function");
    expect(typeof api.getMetadata).toBe("function");
    expect(typeof api.exportTimeline).toBe("function");
    expect(typeof api.extractThumbnails).toBe("function");
  });
});
