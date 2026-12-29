import type { Html } from "effect/ui/html";
import type { Language } from "./language.ts";

/** Any text of a language: all of it but its tag. */
export type Key = Exclude<keyof Language, "locale">;

/** What stands in a text for the name of a wallet, or of a network. */
export interface Names {
  readonly wallet?: string;
  readonly network?: string;
}

/**
 * The children that say a text. Each name in it stands in a `<bdi>` of its own: one that is written
 * in another script does not turn the sentence around it.
 */
export const say = <M>(h: Html.H<M>, language: Language, key: Key, names: Names = {}) =>
  // Every second part is the name between two braces.
  language[key]
    .split(/\{(\w+)\}/)
    .map((part, at) => (at % 2 === 0 ? part : h.bdi(names[part as keyof Names] ?? "")));

/** The same text as characters alone: for an attribute, and for what a screen reader is told. */
export const tell = (language: Language, key: Key, names: Names = {}): string =>
  language[key].replace(/\{(\w+)\}/g, (_, name: keyof Names) => names[name] ?? "");
