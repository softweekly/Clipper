import type { Transition } from "../types/project";

export interface TransitionItem {
  value: Transition["type"];
  label: string;
  category: string;
}

export const TRANSITION_CATALOG: TransitionItem[] = [
  { value: "dissolve", label: "Dissolve", category: "Fade" },
  { value: "fade_to_black", label: "Fade to Black", category: "Fade" },
  { value: "fade_from_black", label: "Fade from Black", category: "Fade" },
  { value: "wipe_right", label: "Wipe Right", category: "Wipe" },
  { value: "wipe_left", label: "Wipe Left", category: "Wipe" },
  { value: "wipe_up", label: "Wipe Up", category: "Wipe" },
  { value: "wipe_down", label: "Wipe Down", category: "Wipe" },
  { value: "slide_left", label: "Slide Left", category: "Slide" },
  { value: "slide_right", label: "Slide Right", category: "Slide" },
  { value: "slide_up", label: "Slide Up", category: "Slide" },
  { value: "slide_down", label: "Slide Down", category: "Slide" },
  { value: "zoom_in", label: "Zoom In", category: "Zoom" },
  { value: "zoom_out", label: "Zoom Out", category: "Zoom" },
  { value: "blur", label: "Blur", category: "Stylized" },
  { value: "pixelate", label: "Pixelate", category: "Stylized" },
  { value: "circle_open", label: "Circle Open", category: "Shape" },
  { value: "circle_close", label: "Circle Close", category: "Shape" },
  { value: "diag_tl", label: "Diagonal Top-Left", category: "Shape" },
  { value: "diag_tr", label: "Diagonal Top-Right", category: "Shape" },
  { value: "diag_bl", label: "Diagonal Bottom-Left", category: "Shape" },
  { value: "diag_br", label: "Diagonal Bottom-Right", category: "Shape" },
];

export const TRANSITION_CATEGORIES = Array.from(
  new Set(TRANSITION_CATALOG.map((t) => t.category)),
);
