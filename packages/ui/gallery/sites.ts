import type { Theme } from "../src/internal/props.ts";

/** Sites that give their accent, their radius and their font, and nothing else. */
export const sites: Record<string, Theme> = {
  none: {},
  orchard: {
    accent: "light-dark(#0a7d5a, #4fd1a5)",
    radius: "8px",
    font: "Georgia, serif",
  },
  // Pale, and with no word on what is read on it.
  sun: { accent: "#ffd02b", radius: "36px", font: "ui-rounded, system-ui" },
  ink: { accent: "light-dark(#111, #fff)", radius: "0px", font: "ui-monospace, monospace" },
};
