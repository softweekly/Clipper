import type { DisplayInfo, RecordingDeviceList } from "../services/api";

export type AudioSourceKind = "none" | "mic" | "system";

/** Human label for a monitor, e.g. `Screen 2 — 1440×900 (primary)`. */
export function displayLabel(display: DisplayInfo, index: number): string {
  const primary = display.primary ? " (primary)" : "";
  return `Screen ${index + 1} — ${display.width}×${display.height}${primary}`;
}

/**
 * Capture rect for the chosen monitor, or `null` for the whole desktop.
 *
 * gdigrab captures pixel regions of the virtual desktop, so a monitor is just its
 * origin and size. A name that is no longer present (a monitor was unplugged)
 * falls back to the full desktop rather than capturing a stale rectangle.
 */
export function cropForDisplay(
  displays: DisplayInfo[],
  name: string,
): { x: number; y: number; width: number; height: number } | null {
  const display = displays.find((entry) => entry.name === name);
  if (!display || display.width <= 0 || display.height <= 0) return null;
  return { x: display.x, y: display.y, width: display.width, height: display.height };
}

/** Devices that carry what the system plays (Stereo Mix, VB-Cable, …). */
export function loopbackDevices(devices: RecordingDeviceList | null): string[] {
  return devices?.loopbackAudio ?? [];
}

/**
 * The audio device a source should use.
 *
 * System audio must come from a loopback capture device. Falling back to a
 * microphone would silently record the room instead of the speakers, so the
 * current choice is kept only when it actually is a loopback device.
 */
export function preferredAudioDevice(
  devices: RecordingDeviceList | null,
  source: AudioSourceKind,
  current: string,
): string {
  if (source !== "system") return current;
  const loopbacks = loopbackDevices(devices);
  if (current && loopbacks.includes(current)) return current;
  return loopbacks[0] ?? current;
}

/** Why system audio cannot be captured, or `null` when it can. */
export function systemAudioProblem(
  devices: RecordingDeviceList | null,
  source: AudioSourceKind,
): string | null {
  if (source !== "system") return null;
  if (loopbackDevices(devices).length > 0) return null;
  return (
    "Windows does not list speakers or headphones as capture devices. Enable “Stereo Mix” " +
    "(Sound settings → Recording tab → right-click → Show Disabled Devices), or install a " +
    "virtual cable such as VB-Cable, then press Refresh."
  );
}
