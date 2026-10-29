import type { DisplayInfo, RecordingDeviceList } from "../src/services/api";
import {
  cropForDisplay,
  displayLabel,
  loopbackDevices,
  preferredAudioDevice,
  systemAudioProblem,
} from "../src/lib/recordingSources";

const displays: DisplayInfo[] = [
  { name: "DISPLAY1", x: 0, y: 0, width: 1920, height: 1080, primary: true },
  { name: "DISPLAY2", x: -1440, y: 0, width: 1440, height: 900, primary: false },
];

const devices = (loopback: string[]): RecordingDeviceList => ({
  video: ["Integrated Camera"],
  audio: ["Microphone (Realtek(R) Audio)", ...loopback],
  loopbackAudio: loopback,
  platform: "windows",
});

describe("cropForDisplay", () => {
  it("maps a monitor to its capture rectangle", () => {
    expect(cropForDisplay(displays, "DISPLAY2")).toEqual({
      x: -1440,
      y: 0,
      width: 1440,
      height: 900,
    });
  });

  it("captures the whole desktop when no monitor is chosen", () => {
    expect(cropForDisplay(displays, "")).toBeNull();
  });

  it("falls back to the desktop for a monitor that is gone", () => {
    // The saved selection referred to a screen that was unplugged.
    expect(cropForDisplay(displays, "DISPLAY9")).toBeNull();
  });
});

describe("displayLabel", () => {
  it("numbers screens and marks the primary", () => {
    expect(displayLabel(displays[0], 0)).toBe("Screen 1 — 1920×1080 (primary)");
    expect(displayLabel(displays[1], 1)).toBe("Screen 2 — 1440×900");
  });
});

describe("system audio", () => {
  it("prefers a loopback device and never falls back to a microphone", () => {
    const withLoopback = devices(["Stereo Mix (Realtek(R) Audio)"]);
    expect(preferredAudioDevice(withLoopback, "system", "Microphone (Realtek(R) Audio)")).toBe(
      "Stereo Mix (Realtek(R) Audio)",
    );
    // Keeps an explicit loopback choice.
    expect(
      preferredAudioDevice(withLoopback, "system", "Stereo Mix (Realtek(R) Audio)"),
    ).toBe("Stereo Mix (Realtek(R) Audio)");
    // With nothing usable, the choice is left alone rather than guessed.
    expect(preferredAudioDevice(devices([]), "system", "Microphone")).toBe("Microphone");
    // Microphone mode is untouched.
    expect(preferredAudioDevice(withLoopback, "mic", "Microphone")).toBe("Microphone");
  });

  it("explains what to enable when Windows offers no loopback", () => {
    expect(systemAudioProblem(devices([]), "system")).toContain("Stereo Mix");
    expect(systemAudioProblem(devices([]), "system")).toContain("VB-Cable");
    expect(systemAudioProblem(devices(["Stereo Mix (Realtek(R) Audio)"]), "system")).toBeNull();
    expect(systemAudioProblem(devices([]), "mic")).toBeNull();
  });

  it("lists only the loopback subset", () => {
    expect(loopbackDevices(devices(["CABLE Output (VB-Audio Virtual Cable)"]))).toEqual([
      "CABLE Output (VB-Audio Virtual Cable)",
    ]);
    expect(loopbackDevices(null)).toEqual([]);
  });
});
