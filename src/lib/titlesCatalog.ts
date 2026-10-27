export interface TitleTemplate {
  id: string;
  label: string;
  style: {
    fontSize: number;
    fontWeight: string;
    color: string;
    background: string;
    position: "center" | "lower_third" | "top";
  };
  defaultText: string;
  duration: number;
}

export const TITLE_TEMPLATES: TitleTemplate[] = [
  {
    id: "title-center",
    label: "Center Title",
    defaultText: "Center Title",
    duration: 5,
    style: {
      fontSize: 64,
      fontWeight: "bold",
      color: "#ffffff",
      background: "transparent",
      position: "center",
    },
  },
  {
    id: "title-lower-third",
    label: "Lower Third",
    defaultText: "Name / Role",
    duration: 5,
    style: {
      fontSize: 36,
      fontWeight: "semibold",
      color: "#ffffff",
      background: "rgba(0,0,0,0.6)",
      position: "lower_third",
    },
  },
  {
    id: "title-top",
    label: "Top Banner",
    defaultText: "Headline",
    duration: 5,
    style: {
      fontSize: 48,
      fontWeight: "bold",
      color: "#ffffff",
      background: "rgba(0,0,0,0.5)",
      position: "top",
    },
  },
  {
    id: "title-neon",
    label: "Neon Sign",
    defaultText: "NEON",
    duration: 5,
    style: {
      fontSize: 72,
      fontWeight: "bold",
      color: "#00ffcc",
      background: "transparent",
      position: "center",
    },
  },
  {
    id: "title-watermark",
    label: "Watermark",
    defaultText: "Watermark",
    duration: 10,
    style: {
      fontSize: 24,
      fontWeight: "normal",
      color: "rgba(255,255,255,0.6)",
      background: "transparent",
      position: "lower_third",
    },
  },
];
