/** What every component is given: how it looks, what it says, and where a panel is drawn. */
import { Record, Schema } from "effect";
import { en } from "./text/en.ts";
import type { Language as Texts } from "./text/language.ts";

/** Schema: a language, whole. A text that is missing does not compile, and does not decode. */
export const Language: Schema.Codec<Texts> = Schema.Struct(
  Record.map(en, () => Schema.String),
) as never;

const text = Schema.optionalKey(Schema.String);

/**
 * The look, where the CSS of the page does not give it. Each one is the CSS variable of its name,
 * `accent` for `--ethect-accent`, and wins over it. Any value of CSS will do, `light-dark()` too: it is
 * written in the page as it is, so none is for a stranger to choose.
 */
export interface Theme {
  /** `"dark"`, for a page that is dark and does not say so in its CSS. Default: as the page. */
  readonly colorScheme?: "light" | "dark" | "light dark";
  readonly accent?: string;
  /** The text on the accent. Default: black or white, whichever is read best. */
  readonly onAccent?: string;
  readonly surface?: string;
  /** What lies on the surface: the tiles, the lines of the account. */
  readonly surfaceRaised?: string;
  readonly text?: string;
  readonly textQuiet?: string;
  readonly line?: string;
  readonly danger?: string;
  readonly success?: string;
  readonly focus?: string;
  readonly backdrop?: string;
  /** Of the panels. Default: `"24px"`. */
  readonly radius?: string;
  /** Default: `"13px"`. */
  readonly buttonRadius?: string;
  readonly iconRadius?: string;
  readonly borderWidth?: string;
  readonly shadow?: string;
  /** What the space between things is made from. Default: `"8px"`. */
  readonly space?: string;
  /** Default: `"48px"`. */
  readonly buttonHeight?: string;
  /** Default: `"406px"`. */
  readonly dialogWidth?: string;
  /** Default: `"292px"`. */
  readonly qrSize?: string;
  /** Default: the font of the page. */
  readonly font?: string;
  readonly fontSize?: string;
  /** Of the names, the titles and the buttons. Default: `"700"`. */
  readonly fontWeight?: string;
  readonly duration?: string;
  readonly ease?: string;
}
export const Theme: Schema.Codec<Theme> = Schema.Struct({
  colorScheme: Schema.optionalKey(Schema.Literals(["light", "dark", "light dark"])),
  accent: text,
  onAccent: text,
  surface: text,
  surfaceRaised: text,
  text,
  textQuiet: text,
  line: text,
  danger: text,
  success: text,
  focus: text,
  backdrop: text,
  radius: text,
  buttonRadius: text,
  iconRadius: text,
  borderWidth: text,
  shadow: text,
  space: text,
  buttonHeight: text,
  dialogWidth: text,
  qrSize: text,
  font: text,
  fontSize: text,
  fontWeight: text,
  duration: text,
  ease: text,
});

/** What every component takes. */
export interface Look {
  /** The texts, from `@ethect/ui/locales` or your own. Default: English. */
  readonly language?: Texts;
  readonly theme?: Theme;
  /** The little mountain over the list of wallets. Default: `true`. */
  readonly mascot?: boolean;
}
export const look = {
  language: Schema.optionalKey(Language),
  theme: Schema.optionalKey(Theme),
  mascot: Schema.optionalKey(Schema.Boolean),
};

/** What a panel takes, beside its look: where it is drawn. */
export interface Placed {
  /**
   * The `id` of its title, for the `aria-labelledby` of the dialog that it is in. The title then
   * takes the focus as the dialog opens. Left out, the panel is a part of the page.
   */
  readonly titleId?: string;
  /** Draws a button that closes it, which emits `RequestedClose`. Default: `false`. */
  readonly canClose?: boolean;
  /** Draws an arrow back on what it shows first, which emits `RequestedBack`. Default: `false`. */
  readonly canGoBack?: boolean;
}
export const placed = {
  titleId: text,
  canClose: Schema.optionalKey(Schema.Boolean),
  canGoBack: Schema.optionalKey(Schema.Boolean),
};
