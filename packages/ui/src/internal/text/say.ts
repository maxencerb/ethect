import { Record } from "effect";
import type { Html } from "effect/ui/html";
import { en } from "./en.ts";
import type { Language, Texts } from "./language.ts";

/** Any text of a language: all of it but its tag. */
export type Key = Exclude<keyof Language, "locale">;

/** What stands in a text for the name of a wallet, or of a network. */
export interface Names {
  readonly wallet?: string;
  readonly network?: string;
}

const whole = new WeakMap<Language, Texts>();

/** All the texts of a language: in English, those that it does not have. */
export const textsOf = (language: Language = en): Texts => {
  const known = whole.get(language);
  if (known !== undefined) return known;
  const texts: Texts = Record.map(en, (text, key) => language[key] ?? text);
  whole.set(language, texts).set(texts, texts);
  return texts;
};

const RIGHT_TO_LEFT = /^(ar|arc|ckb|dv|fa|he|nqo|ps|sd|syr|ug|ur|yi)\b|-(Arab|Hebr|Syrc|Thaa)\b/i;

/** The side that a language is read from. */
export const directionOf = ({ locale }: Language) => (RIGHT_TO_LEFT.test(locale) ? "rtl" : "ltr");

/** The two characters that keep a name in another script from turning the sentence around it. */
const OPENS = "\u2068";
const CLOSES = "\u2069";
const MARKS = /[\u2066-\u2069]/g;
/** What turns a sentence that is read from the left: a letter of a script that is not, or a mark that nobody sees. */
const TURNS =
  /[\p{Cf}\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

/**
 * A name of somebody else, for a text of ours: between two marks that nobody sees where it could turn what is
 * around it. `Open MetaMask` has none.
 */
export const nameText = (texts: Texts, name: string): string =>
  directionOf(texts) === "ltr" && !TURNS.test(name)
    ? name
    : OPENS + name.replace(MARKS, "") + CLOSES;

const write = (text: string, names: Names, as: (name: string) => string) =>
  text.replace(/\{(\w+)\}/g, (_, name: keyof Names) => as(names[name] ?? ""));

/** A text with the names in it, each kept apart by {@link nameText}. */
export const textOf = (texts: Texts, key: Key, names: Names = {}): string =>
  write(texts[key], names, (name) => nameText(texts, name));

/** The same as characters alone: for an attribute, and for what a screen reader is told. */
export const tell = (texts: Texts, key: Key, names: Names = {}): string =>
  write(texts[key], names, (name) => name);

/** The children that say what {@link textOf} gives: a name that has marks is in a `<bdi>`, in their place. */
export const said = <M>(h: Html.H<M>, text: string) =>
  text.split(/\u2068([^\u2069]*)\u2069/).map((part, at) => (at % 2 === 0 ? part : h.bdi(part)));

/** The children of an element that says a text. */
export const say = <M>(h: Html.H<M>, texts: Texts, key: Key, names?: Names) =>
  said(h, textOf(texts, key, names));
