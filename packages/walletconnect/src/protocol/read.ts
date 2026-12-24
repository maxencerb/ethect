/**
 * What the other side sends, read for what it means. Many wallets and many apps speak this
 * protocol, each a little in its own way: a field that is missing or of another type is taken as
 * absent, and one nobody knows is ignored. What cannot be done without is checked by whoever
 * needs it.
 */
import { Predicate, Result } from "effect";
import type { Metadata } from "./metadata.ts";

type Fields = { readonly [key: string]: unknown };

/** The fields of an object, and none for anything else. */
export const fields = (value: unknown): Fields =>
  Predicate.isReadonlyObject(value) ? (value as Fields) : {};

export const text = (value: unknown): string => (Predicate.isString(value) ? value : "");

export const texts = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter(Predicate.isString) : [];

/** The items of a list, and none for anything else. */
export const items = (value: unknown): ReadonlyArray<unknown> =>
  Array.isArray(value) ? (value as ReadonlyArray<unknown>) : [];

/** Whole seconds, or anything counted. */
export const count = (value: unknown): number | undefined =>
  Predicate.isNumber(value) && Number.isSafeInteger(value) ? value : undefined;

/** What a browser runs, or opens itself, in place of the app of a wallet. */
const NOT_AN_APP = new Set([
  "about:",
  "blob:",
  "data:",
  "file:",
  "intent:",
  "javascript:",
  "vbscript:",
  "view-source:",
]);

/** The scheme of an address, or `undefined` when it is none. */
const schemeOf = (address: unknown): string | undefined => {
  try {
    return Predicate.isString(address) ? new URL(address).protocol : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Whether an address the other side gave opens an app when it is put in a link. Nobody has checked
 * it, and in a link of the page `javascript:…` is a script of the page.
 */
const opensAnApp = (address: unknown): address is string => {
  const scheme = schemeOf(address);
  return scheme !== undefined && !NOT_AN_APP.has(scheme);
};

/** The address of a site, and no other: a page puts it in a link. */
const site = (address: unknown): string =>
  /^https?:$/.test(schemeOf(address) ?? "") ? text(address) : "";

export const metadata = (value: unknown): Metadata => {
  const { name, description, url, icons, redirect } = fields(value);
  const { native, universal } = fields(redirect);
  const opens = {
    ...(opensAnApp(native) ? { native } : {}),
    ...(opensAnApp(universal) ? { universal } : {}),
  };
  return {
    name: text(name),
    description: text(description),
    url: site(url),
    icons: texts(icons),
    ...(Object.keys(opens).length === 0 ? {} : { redirect: opens }),
  };
};

/** What a text holds as JSON, and nothing when it is none. */
export const json = (value: string): unknown => {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
};

/** A text of JSON, or a number of it. */
const TOKENS = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/**
 * JSON with its long integers between quotes, which means the same in typed data. A text that is no
 * JSON stays as it is: each quote with no other one to close it has the whole rest read, and a peer
 * can send many of those.
 */
export const quoted = (text: string): string =>
  json(text) === undefined
    ? text
    : text.replace(TOKENS, (found) => (/^-?\d{16,}$/.test(found) ? `"${found}"` : found));

/** The same as {@link json}, with every digit of a long integer: as a number it would be rounded. */
export const exactJson = (value: string): unknown => json(quoted(value));

/**
 * What an answer says, or `undefined` when it is none. A result that is there goes first: an answer
 * may have `"error": null` beside it, and a hash read as a refusal has a person pay twice.
 */
export const outcomeOf = <E>(
  answer: Fields,
  refused: (error: unknown) => E,
): Result.Result<unknown, E> | undefined => {
  const { error, result } = answer;
  if ((result ?? undefined) !== undefined) return Result.succeed(result);
  if ((error ?? undefined) !== undefined) return Result.fail(refused(error));
  if ("result" in answer) return Result.succeed(result);
  return "error" in answer ? Result.fail(refused(error)) : undefined;
};
