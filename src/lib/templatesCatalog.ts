/**
 * Template catalog: ready-made overlay sequences (intro titles, lower thirds,
 * outros, and social CTAs) that are materialised as real text clips on the
 * timeline. Each layer carries an entrance animation that is expressed as
 * keyframes, so the preview and the FFmpeg export both animate it.
 */

export type TemplateAnimation = "fade" | "slide-up" | "zoom" | "none";

export type TemplateTextPosition = "center" | "lower_third" | "top";

export interface TemplateTextStyle {
  fontSize: number;
  fontWeight: string;
  color: string;
  background: string;
  position: TemplateTextPosition;
}

export interface TemplateLayer {
  /** Stable key used for React lists and prompts. */
  id: string;
  /** Human label shown in the prompt dialog. */
  label: string;
  defaultText: string;
  /** Offset from the template start, in seconds. */
  start: number;
  duration: number;
  style: TemplateTextStyle;
  animation: TemplateAnimation;
}

export interface TemplateSpec {
  id: string;
  label: string;
  description: string;
  category: "intros" | "lower-thirds" | "outros" | "social";
  /** Total template length in seconds (used for the info line only). */
  duration: number;
  layers: TemplateLayer[];
}

const TITLE_STYLE: TemplateTextStyle = {
  fontSize: 64,
  fontWeight: "bold",
  color: "#ffffff",
  background: "transparent",
  position: "center",
};

const SUBTITLE_STYLE: TemplateTextStyle = {
  fontSize: 28,
  fontWeight: "500",
  color: "#e8e8e8",
  background: "transparent",
  position: "center",
};

const LOWER_THIRD_STYLE: TemplateTextStyle = {
  fontSize: 34,
  fontWeight: "bold",
  color: "#ffffff",
  background: "rgba(0, 0, 0, 0.65)",
  position: "lower_third",
};

const BANNER_STYLE: TemplateTextStyle = {
  fontSize: 30,
  fontWeight: "600",
  color: "#0a0a0a",
  background: "rgba(0, 200, 96, 0.9)",
  position: "top",
};

const CTA_STYLE: TemplateTextStyle = {
  fontSize: 36,
  fontWeight: "bold",
  color: "#ffffff",
  background: "rgba(0, 0, 0, 0.6)",
  position: "lower_third",
};

export const TEMPLATE_CATALOG: TemplateSpec[] = [
  {
    id: "logo-reveal",
    label: "Logo Reveal",
    description: "Punchy title with a subtitle line that fades up",
    category: "intros",
    duration: 4.5,
    layers: [
      {
        id: "title",
        label: "Channel or brand name",
        defaultText: "CLIPPER",
        start: 0,
        duration: 3,
        style: TITLE_STYLE,
        animation: "zoom",
      },
      {
        id: "subtitle",
        label: "Tagline",
        defaultText: "Cut faster. Ship sooner.",
        start: 0.8,
        duration: 2.6,
        style: SUBTITLE_STYLE,
        animation: "fade",
      },
    ],
  },
  {
    id: "title-card",
    label: "Title Card",
    description: "Single bold opening title",
    category: "intros",
    duration: 4,
    layers: [
      {
        id: "title",
        label: "Title text",
        defaultText: "Episode 01",
        start: 0,
        duration: 3.5,
        style: TITLE_STYLE,
        animation: "fade",
      },
    ],
  },
  {
    id: "quote-card",
    label: "Quote Card",
    description: "Centred quote with an attribution line",
    category: "intros",
    duration: 6,
    layers: [
      {
        id: "quote",
        label: "Quote",
        defaultText: "Editing is rewriting.",
        start: 0,
        duration: 5,
        style: { ...SUBTITLE_STYLE, fontSize: 44, color: "#ffffff" },
        animation: "fade",
      },
      {
        id: "author",
        label: "Attribution",
        defaultText: "— Someone clever",
        start: 1,
        duration: 4,
        style: { ...SUBTITLE_STYLE, fontSize: 22, color: "#b8b8b8" },
        animation: "slide-up",
      },
    ],
  },
  {
    id: "name-strap",
    label: "Name Strap",
    description: "Lower third with a name and role",
    category: "lower-thirds",
    duration: 6,
    layers: [
      {
        id: "name",
        label: "Name",
        defaultText: "Jordan Smith",
        start: 0,
        duration: 5,
        style: LOWER_THIRD_STYLE,
        animation: "slide-up",
      },
      {
        id: "role",
        label: "Role",
        defaultText: "Director of Photography",
        start: 0.3,
        duration: 4.7,
        style: { ...LOWER_THIRD_STYLE, fontSize: 22, fontWeight: "500" },
        animation: "fade",
      },
    ],
  },
  {
    id: "topic-banner",
    label: "Topic Banner",
    description: "High-contrast banner pinned to the top",
    category: "lower-thirds",
    duration: 5,
    layers: [
      {
        id: "topic",
        label: "Topic",
        defaultText: "Chapter 3 — Colour",
        start: 0,
        duration: 4.5,
        style: BANNER_STYLE,
        animation: "slide-up",
      },
    ],
  },
  {
    id: "credits",
    label: "Credits",
    description: "Two-line credit roll",
    category: "outros",
    duration: 7,
    layers: [
      {
        id: "heading",
        label: "Heading",
        defaultText: "Thanks for watching",
        start: 0,
        duration: 6,
        style: TITLE_STYLE,
        animation: "fade",
      },
      {
        id: "credit",
        label: "Credit line",
        defaultText: "Edited with Clipper",
        start: 1.5,
        duration: 4.5,
        style: SUBTITLE_STYLE,
        animation: "slide-up",
      },
    ],
  },
  {
    id: "end-screen",
    label: "End Screen",
    description: "Outro title with a call to action",
    category: "outros",
    duration: 6,
    layers: [
      {
        id: "title",
        label: "Outro title",
        defaultText: "See you next time",
        start: 0,
        duration: 5,
        style: TITLE_STYLE,
        animation: "fade",
      },
      {
        id: "cta",
        label: "Call to action",
        defaultText: "Subscribe for more",
        start: 1,
        duration: 4,
        style: CTA_STYLE,
        animation: "zoom",
      },
    ],
  },
  {
    id: "subscribe",
    label: "Subscribe",
    description: "Short subscribe reminder overlay",
    category: "social",
    duration: 4,
    layers: [
      {
        id: "cta",
        label: "Call to action",
        defaultText: "Like and subscribe",
        start: 0,
        duration: 3.5,
        style: CTA_STYLE,
        animation: "slide-up",
      },
    ],
  },
  {
    id: "hook",
    label: "Social Hook",
    description: "Fast, bold hook line for short-form video",
    category: "social",
    duration: 3,
    layers: [
      {
        id: "hook",
        label: "Hook",
        defaultText: "Wait for it…",
        start: 0,
        duration: 2.5,
        style: { ...TITLE_STYLE, fontSize: 72, background: "rgba(0,0,0,0.35)" },
        animation: "zoom",
      },
    ],
  },
];

export const TEMPLATE_CATEGORIES: { id: TemplateSpec["category"]; label: string }[] = [
  { id: "intros", label: "Intros" },
  { id: "lower-thirds", label: "Lower Thirds" },
  { id: "outros", label: "Outros" },
  { id: "social", label: "Social" },
];

export function findTemplate(id: string): TemplateSpec | undefined {
  return TEMPLATE_CATALOG.find((template) => template.id === id);
}
