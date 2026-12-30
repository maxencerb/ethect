/** What `<ethect-wallet>` says of its button: its attributes, and the language of the page around it. */
import { Exit, Schema, Struct } from "effect";
import type { ElementOptions } from "../WalletUi.ts";
import { WalletButtonProps } from "./button/view.ts";
import { around } from "./reach.ts";
import { en } from "./text/en.ts";
import type { Language } from "./text/language.ts";

const flags: Record<string, boolean> = { "": true, true: true, false: false };

/** The prop that each attribute is, and what its text is as one. */
const props: Record<string, readonly [keyof WalletButtonProps, (text: string) => unknown]> = {
  show: ["show", (text) => text.split(/\s+/).filter((word) => word !== "")],
  size: ["size", (text) => text],
  "network-button": ["networkButton", (text) => text !== "false" && text],
  requests: ["requests", (text) => flags[text] ?? text],
};
const decode = Schema.decodeUnknownExit(WalletButtonProps);

export const names: ReadonlyArray<string> = ["locale", ...Object.keys(props)];

/** The language of a tag, or the one that it is a kind of: `fr-CA` finds `fr`. */
const find = (languages: ReadonlyArray<Language>, tag: string): Language | undefined => {
  const end = tag.lastIndexOf("-");
  return (
    languages.find(({ locale }) => locale.toLowerCase() === tag.toLowerCase()) ??
    (end < 0 ? undefined : find(languages, tag.slice(0, end)))
  );
};

/** What the page is written in where an element is: the nearest `lang`, out of its shadow root too. */
const langAt = (element: Element | null): string =>
  element === null ? "" : (element.getAttribute("lang") ?? langAt(around(element)));

/**
 * The props of the button of an element, over the options of the app. An attribute that does not read
 * is as one that is not there, and `wrong` is told why.
 */
export const read = (
  options: ElementOptions<any>,
  element: Element,
  wrong: (attribute: string, why: unknown) => void,
): WalletButtonProps => {
  const { language = en, locales = [] } = options;
  const languages = [...locales, language];
  const locale = element.getAttribute("locale");
  const own = locale === null ? undefined : find(languages, locale);
  if (locale !== null && own === undefined) wrong("locale", "It is not one of `locales`.");

  const read = {
    ...Struct.omit(options, ["locales", "profile"]),
    language: own ?? find(languages, langAt(element)) ?? language,
  };
  for (const [attribute, [prop, value]] of Object.entries(props)) {
    const text = element.getAttribute(attribute);
    if (text === null) continue;
    const exit = decode({ [prop]: value(text) });
    if (Exit.isSuccess(exit)) Object.assign(read, exit.value);
    else wrong(attribute, exit.cause);
  }
  return read;
};
