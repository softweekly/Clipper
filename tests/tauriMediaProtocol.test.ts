import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("Tauri media asset protocol", () => {
  it("allows the webview to load imported files from disk", () => {
    const config = JSON.parse(
      readFileSync(join(process.cwd(), "src-tauri", "tauri.conf.json"), "utf8"),
    );
    const assetProtocol = config.app.security.assetProtocol;

    expect(assetProtocol?.enable).toBe(true);
    expect(assetProtocol?.scope).toContain("**");
  });
});
