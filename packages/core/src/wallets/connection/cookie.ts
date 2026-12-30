/**
 * A connection in a cookie: what `toJson` writes, percent-encoded, under a name
 * and with what makes a browser keep it until the next visit.
 *
 * ```text
 * toCookie(state)      connection=%7B%22v%22%3A1%2C…%7D; Path=/; Max-Age=31536000; SameSite=Lax
 *                      and `; Secure` on a page of https
 * fromCookie(text)     the first cookie named `connection` in `a=1; connection=…; b=2`,
 *                      decoded, and read as `fromJson` reads it
 *                      no such cookie, or a value that is not percent-encoded → disconnected
 * ```
 *
 * A browser keeps no cookie longer than 4,096 bytes, and says nothing of one it drops: a wallet that
 * gives more accounts than fit has the first ones written. One whose id alone does not fit is not
 * remembered: the cookie of the wallet before it would stay.
 */
import { Array as Arr, Duration, Option } from "effect";
import { asDuration } from "../../internal/duration.ts";
import type { CookieOptions, Disconnected, Reconnecting, State } from "../Connection.ts";
import { fromJson, toJson } from "./json.ts";
import { disconnected, restored } from "./state.ts";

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

/** What a browser keeps: the name, the `=` and the value. */
const LONGEST = 4096;
/** What each account after the first takes: its 42 characters, two quotes and a comma, encoded. */
const ACCOUNT = 51;

/** `name=value`, with as many accounts as a browser keeps. */
const pair = (name: string, state: State): string => {
  const connection = restored(state);
  // The text of `toJson` is always well formed: it encodes.
  const write = (stored: State) => `${name}=${Option.getOrElse(encode(toJson(stored)), () => "")}`;
  const whole = write(connection);
  if (whole.length <= LONGEST) return whole;
  if (connection._tag === "Disconnected") return write(disconnected);
  const kept = connection.accounts.length - Math.ceil((whole.length - LONGEST) / ACCOUNT);
  return kept < 1
    ? write(disconnected)
    : write({ ...connection, accounts: connection.accounts.slice(0, kept) });
};

const storedPair = Option.liftThrowable(pair);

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
 * cookie, or one that is not what `toCookie` writes, it is `Disconnected`.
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
    Option.flatMap((text) => valueOf(text, options?.name)),
    Option.filter((value) => ENCODED.test(value)),
    Option.flatMap(decode),
    Option.getOrUndefined,
    fromJson,
  );

/** An attribute of a cookie holds visible ASCII, and no `;`: that would start another one. */
const WRITABLE = /^[!-:<-~]+$/;

const writable = (value: string | undefined): Option.Option<string> =>
  typeof value === "string" && WRITABLE.test(value) ? Option.some(value) : Option.none();

/** A whole number of seconds. What is no finite duration is a year. */
const seconds = (maxAge: Duration.Input | undefined): number => {
  const lifetime = Option.liftThrowable(asDuration)(maxAge ?? YEAR).pipe(
    Option.flatten,
    Option.filter(Duration.isFinite),
    Option.getOrElse(() => YEAR),
  );
  return Math.floor(Duration.toSeconds(lifetime));
};

/** Whether this is a page of https. A server has no page, and says `secure` itself. */
const isOnHttps = (): boolean =>
  (globalThis as { readonly location?: { readonly protocol?: string } }).location?.protocol ===
  "https:";

/**
 * Writes the connection as the text of a cookie, with its attributes: to give to `document.cookie`,
 * or to send as a `Set-Cookie` header. Never throws. A state that cannot be written is stored as
 * disconnected. On a page of https it is `Secure`: a server, which has no page to look at, gives
 * `secure: true`. Of a wallet with more accounts than a browser keeps in a cookie, about 78, it has
 * the first ones.
 */
export const toCookie = (state: State, options: CookieOptions = {}): string => {
  const name = named(options?.name);
  const partitioned = options?.partitioned === true;
  const sameSite =
    partitioned || options?.sameSite === "none"
      ? "None"
      : options?.sameSite === "strict"
        ? "Strict"
        : "Lax";
  return [
    Option.getOrElse(storedPair(name, state), () => pair(name, disconnected)),
    `Path=${Option.getOrElse(writable(options?.path), () => "/")}`,
    ...Option.toArray(Option.map(writable(options?.domain), (domain) => `Domain=${domain}`)),
    `Max-Age=${seconds(options?.maxAge)}`,
    `SameSite=${sameSite}`,
    // A browser refuses `SameSite=None` on a cookie that is not `Secure`.
    ...((options?.secure ?? isOnHttps()) || sameSite === "None" ? ["Secure"] : []),
    ...(partitioned ? ["Partitioned"] : []),
  ].join("; ");
};
