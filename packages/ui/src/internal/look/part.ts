import type { Look, Theme } from "../props.ts";
import { en } from "../text/en.ts";

const RIGHT_TO_LEFT = /^(ar|arc|ckb|dv|fa|he|nqo|ps|sd|syr|ug|ur|yi)\b|-(Arab|Hebr|Syrc|Thaa)\b/i;

/** `onAccent` as `--ethect-on-accent`. */
const variable = (name: string) =>
  `--ethect-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

const styles = ({ colorScheme, ...variables }: Theme) =>
  Object.entries({
    "color-scheme": colorScheme,
    ...Object.fromEntries(
      Object.entries(variables).map(([name, value]) => [variable(name), value]),
    ),
  })
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name}:${value}`)
    .join(";");

/**
 * What the root of a part has. The language and the direction are those of its texts, whatever the
 * page has. The theme is CSS variables on the element itself, which win over those of the page.
 */
export const part = ({ language = en, theme }: Look) => ({
  lang: language.locale,
  dir: RIGHT_TO_LEFT.test(language.locale) ? "rtl" : "ltr",
  style: theme && (styles(theme) || undefined),
});
