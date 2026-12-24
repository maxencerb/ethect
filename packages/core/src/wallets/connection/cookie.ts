/**
 * A connection in a cookie: what `toJson` writes, percent-encoded, under a name
 * and with what makes a browser keep it until the next visit.
 *
 * ```text
 * toCookie(state)      connection=%7B%22v%22%3A1%2C…%7D; Path=/; Max-Age=31536000; SameSite=Lax
 * fromCookie(text)     the first cookie named `connection` in `a=1; connection=…; b=2`,
 *                      decoded, and read as `fromJson` reads it
 *                      no such cookie, or a value that is not percent-encoded → disconnected
 * ```
 */
import { Array as Arr, Duration, Option } from "effect";
import type { CookieOptions, Disconnected, Reconnecting, State } from "../Connection.ts";
import { fromJson, toJson } from "./json.ts";

const NAME = "connection";
const YEAR = Duration.days(365);

// Both throw on text that is not well formed: a lone surrogate, a cut escape.
const encode = Option.liftThrowable(encodeURIComponent);
const decode = Option.liftThrowable(decodeURIComponent);

/**
 * The name as a cookie has it. It is percent-encoded like the value, so that no
 * name breaks the cookie, and a name that cannot be is the default one.
 */
const named = (name: string | undefined): string =>
  encode(name ?? NAME).pipe(
    Option.filter((written) => written !== ""),
    Option.getOrElse(() => NAME),
  );

/** What percent-encoding writes, and nothing else: a value with a quote or a brace was not. */
const ENCODED = /^[\w\-.!~*'()%]*$/;

/** The value of the first cookie of that name, as it is in the text. */
export const valueOf = (cookies: string, name: string | undefined): Option.Option<string> =>
  Arr.findFirst(cookies.split(";"), (pair) => {
    const at = pair.indexOf("=");
    return at !== -1 && pair.slice(0, at).trim() === named(name)
      ? Option.some(pair.slice(at + 1).trim())
      : Option.none();
  });

/**
 * Reads the connection in the text of cookies: `document.cookie` in a browser,
 * the `Cookie` header on a server. Never fails and never throws: with no such
 * cookie, or one that is not what `toCookie` writes, it is `disconnected`.
 *
 * The id of a wallet is as the cookie has it: escape `<` to write the state in a `<script>` tag.
 */
export const fromCookie = (
  cookies: string | null | undefined,
  options: {
    /** The name of the cookie. Default `"connection"`. */
    readonly name?: string;
  } = {},
): Disconnected | Reconnecting =>
  Option.some(cookies).pipe(
    Option.filter((text): text is string => typeof text === "string"),
    Option.flatMap((text) => valueOf(text, options.name)),
    Option.filter((value) => ENCODED.test(value)),
    Option.flatMap(decode),
    Option.getOrUndefined,
    fromJson,
  );

/** An attribute of a cookie holds visible ASCII, and no `;`: that would start another one. */
const WRITABLE = /^[!-:<-~]+$/;

const writable = (value: string | undefined): Option.Option<string> =>
  Option.filter(Option.fromUndefinedOr(value), (text) => WRITABLE.test(text));

/** A whole number of seconds. What is no finite duration is a year. */
const seconds = (maxAge: Duration.Input | undefined): number => {
  const lifetime = Option.liftThrowable(Duration.fromInput)(maxAge ?? YEAR).pipe(
    Option.flatten,
    // `Duration` reads a number that is none as no time at all, which would delete the cookie.
    Option.filter((duration) => Duration.isFinite(duration) && !Number.isNaN(maxAge)),
    Option.getOrElse(() => YEAR),
  );
  return Math.floor(Duration.toSeconds(lifetime));
};

const SAME_SITE = { strict: "Strict", lax: "Lax", none: "None" } as const;

/**
 * Writes the connection as the text of a cookie, with its attributes: to give to `document.cookie`,
 * or to send as a `Set-Cookie` header. Never throws.
 */
export const toCookie = (state: State, options: CookieOptions = {}): string => {
  const partitioned = options.partitioned === true;
  const sameSite = partitioned
    ? SAME_SITE.none
    : (SAME_SITE[options.sameSite ?? "lax"] ?? SAME_SITE.lax);
  return [
    // The text of `toJson` is always well formed: it encodes.
    `${named(options.name)}=${Option.getOrElse(encode(toJson(state)), () => "")}`,
    `Path=${Option.getOrElse(writable(options.path), () => "/")}`,
    ...Option.toArray(Option.map(writable(options.domain), (domain) => `Domain=${domain}`)),
    `Max-Age=${seconds(options.maxAge)}`,
    `SameSite=${sameSite}`,
    // A browser refuses `SameSite=None` on a cookie that is not `Secure`.
    ...(options.secure === true || sameSite === SAME_SITE.none ? ["Secure"] : []),
    ...(partitioned ? ["Partitioned"] : []),
  ].join("; ");
};
