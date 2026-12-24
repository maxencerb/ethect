/**
 * What the other side sends, read for what it means. Many wallets and many apps speak this
 * protocol, each a little in its own way: a field that is missing or of another type is taken as
 * absent, and one nobody knows is ignored. What cannot be done without is checked by whoever
 * needs it.
 */
import { Predicate } from "effect";
import type { Metadata } from "./metadata.ts";

type Fields = { readonly [key: string]: unknown };

/** The fields of an object, and none for anything else. */
export const fields = (value: unknown): Fields =>
  Predicate.isReadonlyObject(value) ? (value as Fields) : {};

export const text = (value: unknown): string => (Predicate.isString(value) ? value : "");

export const texts = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter(Predicate.isString) : [];

/** Whole seconds, or anything counted. */
export const count = (value: unknown): number | undefined =>
  Predicate.isNumber(value) && Number.isSafeInteger(value) ? value : undefined;

/** What a browser runs, or opens as a page of this one, in place of an app. */
const NOT_AN_APP = new Set(["javascript:", "data:", "vbscript:", "blob:", "file:"]);

/**
 * Whether an address the other side gave can be put in a link. Nobody has checked it, and in a link
 * of the page `javascript:…` is a script of the page.
 */
const opensAnApp = (address: unknown): address is string => {
  try {
    return Predicate.isString(address) && !NOT_AN_APP.has(new URL(address).protocol);
  } catch {
    return false;
  }
};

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
    url: text(url),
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
