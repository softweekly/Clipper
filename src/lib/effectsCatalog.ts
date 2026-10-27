export interface EffectItem {
  id: string;
  label: string;
  description: string;
  params: Record<string, unknown>;
  enabled?: boolean;
}

export interface EffectCategory {
  id: string;
  label: string;
  items: EffectItem[];
}

export const EFFECT_CATALOG: EffectCategory[] = [
  {
    id: "color",
    label: "Color & Tone",
    items: [
      { id: "brightness", label: "Brightness", description: "Adjust overall brightness", params: { value: 110 } },
      { id: "contrast", label: "Contrast", description: "Increase or decrease contrast", params: { value: 120 } },
      { id: "saturate", label: "Saturation", description: "Boost or reduce color saturation", params: { value: 130 } },
      { id: "grayscale", label: "Grayscale", description: "Remove all color", params: { value: 100 } },
      { id: "sepia", label: "Sepia", description: "Warm vintage tone", params: { value: 80 } },
      { id: "hue-rotate", label: "Hue Rotate", description: "Shift the hue wheel", params: { value: 45 } },
      { id: "invert", label: "Invert", description: "Invert colors", params: { value: 100 } },
    ],
  },
  {
    id: "blur-distort",
    label: "Blur & Distort",
    items: [
      { id: "blur", label: "Gaussian Blur", description: "Soft blur effect", params: { value: 4 } },
    ],
  },
  {
    id: "blend",
    label: "Blend Modes",
    items: [
      { id: "blend-mode", label: "Screen", description: "Lighten blend", params: { value: "screen" }, enabled: true },
      { id: "blend-mode", label: "Multiply", description: "Darken blend", params: { value: "multiply" }, enabled: true },
      { id: "blend-mode", label: "Overlay", description: "Contrast blend", params: { value: "overlay" }, enabled: true },
      { id: "blend-mode", label: "Difference", description: "Invert difference blend", params: { value: "difference" }, enabled: true },
    ],
  },
  {
    id: "audio",
    label: "Audio",
    items: [
      { id: "audio-normalize", label: "Normalize Loudness", description: "Even out audio levels", params: { enabled: true }, enabled: true },
      { id: "audio-noise-reduction", label: "Noise Reduction", description: "Reduce background noise", params: { enabled: true }, enabled: true },
    ],
  },
  {
    id: "ai",
    label: "AI / Key",
    items: [
      { id: "chroma-key", label: "Chroma Key", description: "Remove a solid background color", params: { color: "#00ff00", similarity: 0.25, blend: 0.15 }, enabled: true },
    ],
  },
];
