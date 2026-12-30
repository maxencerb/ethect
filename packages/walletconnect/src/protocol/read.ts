/**
 * What the other side sends, read for what it means. Many wallets and many apps speak this
 * protocol, each a little in its own way: a field that is missing or of another type is taken as
 * absent, and one nobody knows is ignored. What cannot be done without is checked by whoever
 * needs it.
 */
import { Effect, Option, Predicate, Result, Schema } from "effect";
import type { Metadata } from "./metadata.ts";
import { visible } from "./visible.ts";

/** A field as the other side may write it: one that is missing, or of another type, is absent. */
export const field = <S extends Schema.Constraint>(schema: S) =>
  Schema.optionalKey(schema).pipe(Schema.catchDecoding(() => Effect.succeedNone));

type Fields = { readonly [key: string]: unknown };

/**
 * Reads an object whose every field is a {@link field}. What is no object at all is one with none of
 * them.
 */
export const reading = <A extends object>(schema: Schema.Codec<A, unknown>) => {
  const read = Schema.decodeUnknownOption(schema);
  return (value: unknown): A => Option.getOrElse(read(value), () => ({}) as A);
};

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

/** A text of the other side as it is told back: its beginning, when it is long. */
export const short = (value: unknown): string => {
  const said = Predicate.isString(value) ? value : (JSON.stringify(value) ?? "nothing");
  return said.length > 100 ? `${said.slice(0, 100)}…` : said;
};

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

/**
 * The longest address that is read, and the most there is of the rest: a store keeps it, and a page
 * shows it.
 */
const LONGEST = 2_000;
const NAME = 200;
const DESCRIPTION = 1_000;
const ICONS = 5;

/**
 * The scheme of an address, or `undefined` when it is none, or one that hides a part of it. One with
 * a name to sign in with is read as another site: `https://app.example.com@evil.example`.
 */
const schemeOf = (address: unknown): string | undefined => {
  try {
    if (!Predicate.isString(address) || address.length > LONGEST) return undefined;
    const { password, protocol, username } = new URL(address);
    return visible(address) === address && username === "" && password === ""
      ? protocol
      : undefined;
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

/**
 * What a browser opens itself, with nothing that keeps it from being changed on its way, and what a
 * phone or a computer does: a call, a message to write, another machine to go to, an install.
 */
const NOT_A_WALLET = new Set([
  "afp:",
  "facetime-audio:",
  "facetime:",
  "ftp:",
  "http:",
  "itms-services:",
  "mailto:",
  "nfs:",
  "sftp:",
  "smb:",
  "sms:",
  "ssh:",
  "tel:",
  "telnet:",
  "vnc:",
  "ws:",
  "wss:",
]);

/**
 * What the links of an app begin with, over https or by a scheme of its own, with no space: a browser
 * passes over one, and a page may read another address. With a scheme there is a plain path at most,
 * `wallet://main`: the link goes on where it ends, and anything more, such as a second address, is for
 * the app of that scheme to do something else than to open.
 */
const BEGINS = /^(?:https:\/\/\S*$|[a-z][a-z\d+.-]*:\/\/[\w./-]*$)/i;

/**
 * What the links to the app of a wallet begin with, of the addresses the wallet gives: the
 * universal one, or else the native one. It is over https, or of a scheme of its own, `wallet://`.
 * Anything else, `javascript:…` or `tel:…`, is left out: a page tells a person to click it.
 */
export const appLink = (addresses: unknown): string | undefined => {
  const { native, universal } = fields(addresses);
  return [universal, native].find(
    (address): address is string =>
      opensAnApp(address) && BEGINS.test(address) && !NOT_A_WALLET.has(schemeOf(address)!),
  );
};

/** The address of a site, and no other: a page puts it in a link. */
export const site = (address: unknown): string =>
  /^https?:$/.test(schemeOf(address) ?? "") ? text(address) : "";

/**
 * The beginning of a text, on one line and with nothing hidden in it. A name of two lines has its
 * second one read as a line of whoever shows it: "Verified by your wallet".
 */
const shown = (value: unknown, most: number): string =>
  visible(
    Array.from(text(value).slice(0, 2 * most))
      .slice(0, most)
      .join("")
      .replace(/[\r\n\t]+/g, " "),
  );

/** An address that opens an app when it is put in a link. */
const Opens = field(Schema.String.check(Schema.makeFilter(opensAnApp)));

const said = reading(
  Schema.Struct({
    name: field(Schema.String),
    description: field(Schema.String),
    url: field(Schema.String),
    icons: field(Schema.Array(Schema.Unknown)),
    redirect: field(Schema.Struct({ native: Opens, universal: Opens })),
  }),
);

export const metadata = (value: unknown): Metadata => {
  const { name, description, url, icons, redirect = {} } = said(value);
  return {
    name: shown(name, NAME),
    description: shown(description, DESCRIPTION),
    url: site(url),
    // a picture is asked for as soon as it is shown: of a site, and not of what is on the network
    // of the person
    icons: texts(icons)
      .filter((icon) => schemeOf(icon) === "https:")
      .slice(0, ICONS),
    ...(Object.keys(redirect).length === 0 ? {} : { redirect }),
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
const TOKENS = /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/**
 * JSON with its long integers between quotes, which means the same in typed data. A text that is no
 * JSON stays as it is: each quote with no other one to close it has the whole rest read, and a peer
 * can send many of those.
 */
export const quoted = (text: string): string =>
  json(text) === undefined
    ? text
    : text.replace(TOKENS, (found) => (/^-?\d{16,}$/.test(found) ? `"${found}"` : found));

/**
 * The same as {@link json}, with every digit of a long integer: as a number it would be rounded.
 */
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
