import type React from "react";
import { useEffect, useRef } from "react";

interface AudioWaveformProps {
  seed?: string;
}

// Deterministic pseudo-random generator so the waveform doesn't shimmer.
function mulberry32(a: number): () => number {
  return () => {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >> 7), t | 61);
    return ((t ^ (t >> 14)) >> 0) / 4294967296;
  };
}

function hash(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h << 5) - h + str.charCodeAt(i);
    h |= 0;
  }
  return Math.abs(h);
}

export const AudioWaveform: React.FC<AudioWaveformProps> = ({ seed = "audio" }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = canvas.offsetWidth || 120;
    const height = 36;
    canvas.width = width;
    canvas.height = height;

    ctx.clearRect(0, 0, width, height);

    const rnd = mulberry32(hash(seed));
    const barWidth = 2;
    const gap = 1;
    const bars = Math.max(1, Math.floor(width / (barWidth + gap)));
    const center = height / 2;

    // Draw low-amplitude baseline bars
    ctx.fillStyle = "rgba(100, 200, 255, 0.4)";
    for (let i = 0; i < bars; i++) {
      const amplitude = 2 + rnd() * 6;
      const x = i * (barWidth + gap);
      ctx.fillRect(x, center - amplitude / 2, barWidth, amplitude);
    }

    // Draw a few louder peaks
    ctx.fillStyle = "rgba(100, 220, 255, 0.85)";
    const peaks = Math.max(3, Math.floor(bars / 12));
    for (let p = 0; p < peaks; p++) {
      const centerIndex = Math.floor(rnd() * bars);
      const peakWidth = 3 + Math.floor(rnd() * 6);
      const maxAmp = 10 + rnd() * 12;
      for (let i = -peakWidth; i <= peakWidth; i++) {
        const idx = centerIndex + i;
        if (idx < 0 || idx >= bars) continue;
        const factor = 1 - Math.abs(i) / (peakWidth + 1);
        const amplitude = maxAmp * factor;
        const x = idx * (barWidth + gap);
        ctx.fillRect(x, center - amplitude / 2, barWidth, amplitude);
      }
    }
  }, [seed]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-9"
      style={{ minWidth: "100%" }}
    />
  );
};
