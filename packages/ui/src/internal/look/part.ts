import type { Inside, Look, Placed, Theme } from "../props.ts";
import { en } from "../text/en.ts";
import { directionOf, textsOf } from "../text/say.ts";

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
  dir: directionOf(language),
  style: theme && (styles(theme) || undefined),
});

/** What a panel tells the one with no look that it is made over. */
export const insideOf = ({ canGoBack, language, titleId }: Look & Placed): Inside => ({
  language: textsOf(language),
  ...(titleId !== undefined && { inDialog: true }),
  ...(canGoBack !== undefined && { canGoBack }),
});
