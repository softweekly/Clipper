import type React from "react";
import { useEffect, useRef, useState } from "react";
import { getWaveform } from "../services/waveforms";
import { slicePeaks, warpPeaks } from "../lib/waveformPeaks";
import type { Clip } from "../types/project";
import { activeSpeedPoints, sourceTimeAtPoints } from "../lib/speedCurve";

interface AudioWaveformProps {
  path?: string;
  width?: number;
  seed?: string;
  color?: string;
  /** Where the clip starts inside the source, and how much of it is shown. */
  offset?: number;
  duration?: number;
  sourceDuration?: number;
  speed?: number;
  /**
   * Clip whose speed ramp/curve defines the time mapping. When the clip has a
   * variable rate the peaks are resampled instead of sliced, so slow motion
   * draws fewer peaks across the same pixels.
   */
  speedClip?: Clip;
  /** Strip height in pixels. */
  height?: number;
  /** Draw flatter when the track is muted, so the picture tells the truth. */
  muted?: boolean;
}

function drawSilence(ctx: CanvasRenderingContext2D, width: number, height: number) {
  // No peaks (silent source, or extraction failed): a flat line, not invented bars.
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "rgba(120, 160, 190, 0.35)";
  ctx.fillRect(0, height / 2 - 0.5, width, 1);
}

export const AudioWaveform: React.FC<AudioWaveformProps> = ({
  path,
  width: targetWidth,
  seed = "audio",
  color = "rgba(100, 220, 255, 0.85)",
  offset = 0,
  duration = 0,
  sourceDuration = 0,
  speed = 1,
  speedClip,
  height = 36,
  muted = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [data, setData] = useState<number[] | null>(null);

  useEffect(() => {
    if (!path) return;
    const samples = Math.max(40, Math.min(400, Math.ceil(targetWidth || 120 / 3)));
    let cancelled = false;
    getWaveform(path, samples).then((envelope) => {
      // Trust the type, verify the shape: a malformed payload must degrade to a
      // flat line, not take the whole timeline down with it.
      if (!cancelled) setData(Array.isArray(envelope) ? envelope : []);
    });
    return () => {
      cancelled = true;
    };
  }, [path, targetWidth]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = Math.max(1, Math.round(targetWidth || canvas.offsetWidth || 120));
    canvas.width = width;
    canvas.height = height;

    if (!data || data.length === 0) {
      drawSilence(ctx, width, height);
      return;
    }

    const barWidth = 2;
    const gap = 1;
    const center = height / 2;
    const bars = Math.max(1, Math.floor(width / (barWidth + gap)));

    // Only the trimmed window of the source belongs to this clip. A variable
    // rate is resampled per column; a constant rate is a simple slice.
    const speedPoints = speedClip ? activeSpeedPoints(speedClip) : undefined;
    const visible =
      duration <= 0
        ? data
        : speedPoints && speedPoints.length > 1
          ? warpPeaks(data, bars, sourceDuration, duration, (localTime) =>
              (speedClip?.offset ?? 0) +
              sourceTimeAtPoints(speedPoints, localTime, duration),
            )
          : slicePeaks(data, offset, duration, sourceDuration, speed);

    ctx.clearRect(0, 0, width, height);
    const step = visible.length / bars;

    ctx.fillStyle = muted ? "rgba(120, 160, 190, 0.35)" : color;
    for (let i = 0; i < bars; i++) {
      const idx = Math.min(visible.length - 1, Math.floor(i * step));
      const amplitude = Math.max(1, visible[idx] * (height - 4));
      const x = i * (barWidth + gap);
      ctx.fillRect(x, center - amplitude / 2, barWidth, amplitude);
    }
  }, [data, seed, targetWidth, color, height, muted, offset, duration, sourceDuration, speed, speedClip]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="clip-waveform"
      className="w-full"
      style={{ minWidth: "100%", height }}
    />
  );
};
