import type React from "react";
import { useEffect, useRef, useState } from "react";
import { getWaveform } from "../services/waveforms";

interface AudioWaveformProps {
  path?: string;
  width?: number;
  seed?: string;
  color?: string;
}

// Deterministic pseudo-random generator so the placeholder doesn't shimmer.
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

function drawPlaceholder(ctx: CanvasRenderingContext2D, width: number, height: number, seed: string) {
  ctx.clearRect(0, 0, width, height);
  const rnd = mulberry32(hash(seed));
  const barWidth = 2;
  const gap = 1;
  const bars = Math.max(1, Math.floor(width / (barWidth + gap)));
  const center = height / 2;

  ctx.fillStyle = "rgba(100, 200, 255, 0.25)";
  for (let i = 0; i < bars; i++) {
    const amplitude = 2 + rnd() * 6;
    const x = i * (barWidth + gap);
    ctx.fillRect(x, center - amplitude / 2, barWidth, amplitude);
  }
}

export const AudioWaveform: React.FC<AudioWaveformProps> = ({
  path,
  width: targetWidth,
  seed = "audio",
  color = "rgba(100, 220, 255, 0.85)",
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [data, setData] = useState<number[] | null>(null);

  useEffect(() => {
    if (!path) return;
    const samples = Math.max(40, Math.min(400, Math.ceil(targetWidth || 120 / 3)));
    let cancelled = false;
    getWaveform(path, samples).then((envelope) => {
      if (!cancelled) setData(envelope);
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

    const width = targetWidth || canvas.offsetWidth || 120;
    const height = 36;
    canvas.width = width;
    canvas.height = height;

    if (!data || data.length === 0) {
      drawPlaceholder(ctx, width, height, seed);
      return;
    }

    ctx.clearRect(0, 0, width, height);
    const barWidth = 2;
    const gap = 1;
    const center = height / 2;
    const bars = Math.max(1, Math.floor(width / (barWidth + gap)));
    const step = data.length / bars;

    ctx.fillStyle = color;
    for (let i = 0; i < bars; i++) {
      const idx = Math.min(data.length - 1, Math.floor(i * step));
      const amplitude = Math.max(1, data[idx] * (height - 4));
      const x = i * (barWidth + gap);
      ctx.fillRect(x, center - amplitude / 2, barWidth, amplitude);
    }
  }, [data, seed, targetWidth, color]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-9"
      style={{ minWidth: "100%" }}
    />
  );
};
