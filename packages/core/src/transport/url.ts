import { Redacted } from "effect";
import { RpcError } from "../errors/RpcError.ts";
import { TransportError } from "../errors/TransportError.ts";
import { malformed } from "./jsonRpc.ts";
import type { Error } from "./service.ts";
import type { HttpOptions, Url } from "./Transport.ts";

// Declared in the file of its module, `Transport`.
export type { Url } from "./Transport.ts";

/** The URL itself, for the one place that connects to it. */
export const reveal = <U extends string | URL>(url: U | Redacted.Redacted<string>): U | string =>
  Redacted.isRedacted(url) ? Redacted.value(url) : url;

const parsed = (url: string): ReadonlyArray<URL> => {
  try {
    // in a page, `/rpc` is on the host of the page
    return [new URL(url, url.trimStart().startsWith("/") ? globalThis.location?.href : undefined)];
  } catch {
    return [];
  }
};

/**
 * What is wrong with what was given for a URL: there is none, or nobody could connect to it.
 * One with no scheme is no URL: a page would read `rpc.example.com/v2` as a path of its own
 * site. It is `undefined` for a URL.
 */
export const wrongWith = (url: Url | URL): "absent" | "unreadable" | undefined => {
  let text: string;
  try {
    text = String(reveal(url) ?? "").trim();
  } catch {
    // a secret that was wiped
    return "absent";
  }
  if (text === "") return "absent";
  return /^(?:[a-z][a-z0-9+.-]*:\/)?\//i.test(text) && parsed(text).length > 0
    ? undefined
    : "unreadable";
};

/**
 * The URL as it is named, by a failure and by the member of a merged transport it is. A plain
 * one is its host, since a key is most often in the path or in the query. One that cannot be
 * read is not repeated: nobody knows what is in it. A secret one is `<redacted>`, with its
 * label when it has one: with some providers the key is the host.
 */
export const named = (url: Url | URL): string => {
  if (Redacted.isRedacted(url)) {
    return url.label === undefined ? "<redacted>" : `<redacted:${url.label}>`;
  }
  return parsed(String(url))[0]?.host || "an invalid URL";
};

/** Where a request goes, as the attributes of its span say it. Of a secret URL, its name. */
export const attributesOf = (url: Url | URL): Record<string, string | number> => {
  const parts = Redacted.isRedacted(url) ? undefined : parsed(String(url))[0];
  if (parts === undefined) return { "server.address": named(url) };
  return {
    "url.scheme": parts.protocol.slice(0, -1),
    "server.address": parts.hostname,
    ...(parts.port === "" ? {} : { "server.port": Number(parts.port) }),
  };
};

/** Writes a text in another way, where it can be written so. */
const attempted = (write: (text: string) => string) => (text: string) => {
  try {
    return write(text);
  } catch {
    return text;
  }
};

/** A text of a URL without its percent signs, and a text with those of a URL. */
const decoded = attempted(decodeURIComponent);
const encoded = attempted(encodeURIComponent);

/** A URL as a request is made to it. */
export interface Asked {
  readonly url: string | URL;
  /** The `Authorization` header of the user and the password that were in the URL. */
  readonly authorization?: string;
}

/**
 * The URL a request goes to. `fetch` refuses one with a user in it, `https://user:password@host`:
 * they are the `Authorization` header instead, as a browser and `curl` send them.
 */
export const asked = (url: Url | URL): Asked => {
  const revealed = reveal(url);
  if (!String(revealed).includes("@")) return { url: revealed };
  const [parts] = parsed(String(revealed));
  if (parts === undefined || (parts.username === "" && parts.password === "")) {
    return { url: revealed };
  }
  const user = `${decoded(parts.username)}:${decoded(parts.password)}`;
  parts.username = "";
  parts.password = "";
  // `btoa` takes one byte a character
  const bytes = String.fromCharCode(...new TextEncoder().encode(user));
  return { url: parts.href, authorization: `Basic ${btoa(bytes)}` };
};

type Headers = HttpOptions["headers"];

/** Every header of a request to `asked`, by name in lower case: what a program gives comes last. */
export const headersOf = (
  { authorization }: Asked,
  given: Headers,
): Readonly<Record<string, string>> => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (authorization !== undefined) headers["authorization"] = authorization;
  for (const [name, value] of Object.entries(given ?? {})) {
    headers[name.toLowerCase()] = String(reveal(value));
  }
  return headers;
};

// A key is long. A shorter piece of a path or of a query (`v2`, `rpc`) is a word of any text.
const longEnoughForAKey = 8;

/**
 * Every way a secret URL may be written in a text: as it was given, as a URL parser writes it,
 * and each part of it that can hold a key. A key is in the path with most providers, and in the
 * host or the query with others. A server may repeat the key alone: a long piece of the host, of the
 * path or of the query is three more spellings, as it is in the URL, decoded and encoded. Its user
 * and its password are looked for in `carriedBy`.
 */
const spellings = (url: string): ReadonlyArray<string> =>
  [
    url,
    ...parsed(url).flatMap((parts) => [
      parts.href,
      parts.host,
      parts.hostname,
      parts.pathname + parts.search,
      parts.pathname,
      parts.search,
      ...[
        ...parts.hostname.split("."),
        ...parts.pathname.split("/"),
        ...parts.searchParams.values(),
        // a value as it is in the URL, and a name that has none
        ...parts.search
          .slice(1)
          .split("&")
          .map((pair) => pair.slice(pair.indexOf("=") + 1)),
      ]
        .flatMap((piece) => [piece, decoded(piece), encoded(piece)])
        .filter((piece) => piece.length >= longEnoughForAKey),
    ]),
  ]
    // "/" and "" are parts of every URL, and say nothing of this one
    .filter((spelling) => spelling.length > 1)
    .toSorted((a, b) => b.length - a.length);

/** A slash. A text in JSON may write it `\/`, and `\\\/` when it is in a text of that JSON. */
const slash = String.raw`\\{0,3}/`;

const literally = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("/", () => slash);

/**
 * How a URL that is no secret is found in a text: by its path, whole or alone, and with
 * whatever query follows it.
 *
 * ```text
 * https://rpc.example.com/v2/my-key?a=1   its path after a host, whichever it is: a server may
 * eu.example.com/v2/my-key                have sent the request to another one
 * Cannot POST /v2/my-key                  its path, where a path starts
 * sepolia/v2/my-key, /v2/my-key-2         another path: left as it is
 * ```
 *
 * A piece of the path is a word of any text: it is left, and so is a key said alone.
 */
const found = (url: string): RegExp | undefined => {
  // a path of the site of a page is a word like another: `/rpc`
  const [parts] = url.trimStart().startsWith("/") ? [] : parsed(url);
  if (parts === undefined) return undefined;
  const path = parts.pathname.replace(/\/+$/, "");
  const scheme = `(?:https?|wss?):${slash}${slash}`;
  const itsHost = String.raw`${literally(parts.hostname)}(?::\d+)?`;
  const query = String.raw`[?#][^\s"'<>)]*`;
  // the start of a path alone, and what is before it: kept
  const start = String.raw`(^|[^\w/])`;
  const end = String.raw`(?:(?:${slash})?${query}|${slash}(?![\w%.~-]))?`;
  return new RegExp(
    path === ""
      ? // with no path, its host tells it
        String.raw`${scheme}(?:[^\s/?#@"'<>\\]*@)?${itsHost}${end}|(?:${itsHost}|${start})${slash}${query}`
      : String.raw`(?:${scheme}[^\s/?#"'<>\\]*|${itsHost}|${start})(?:${[path, decoded(path)].map(literally).join("|")})(?![\w%-])${end}`,
    "gi",
  );
};

/**
 * Writes a text without a URL: wherever it is found, there is its name. A secret URL is
 * unwrapped here: it is for the texts of one failure, and is not to be kept.
 */
const withoutUrl = (url: Url | URL): ((text: string) => string) => {
  const name = named(url);
  if (Redacted.isRedacted(url)) {
    const spelled = spellings(Redacted.value(url)).map(literally).join("|");
    // one that is empty is found nowhere
    const its = new RegExp(spelled || "(?!)", "gi");
    return (text) => text.replace(its, () => name);
  }
  const its = found(String(url));
  return its === undefined
    ? (text) => text
    : (text) => text.replace(its, (_, before: string | undefined = "") => before + name);
};

// Shorter than this, a secret is looked for as a word of its own: `me` is in `method`.
const longEnoughToStandOut = 4;

/**
 * What a request carries that is not to be repeated, by the header it is in: the user and the
 * password of its URL and the headers given as a `Redacted`, whatever their length, and the long
 * words of the others.
 */
const carriedBy = (url: Url | URL, headers: Headers): ReadonlyMap<string, string> => {
  const carried = new Map<string, string>();
  // whole, without its scheme, `Bearer a-token`, and each value of a cookie, `id=a-token; theme=dark`
  const secret = (name: string, value: string) => {
    const [first = "", ...others] = value.trim().split(/[\s;]+/);
    for (const said of [value.trim(), ...others]) carried.set(said, name);
    for (const said of [
      first,
      ...others.concat(first).map((pair) => pair.replace(/^[^=]*=/, "")),
    ]) {
      if (said.length >= longEnoughForAKey) carried.set(said, name);
    }
  };
  const { authorization } = asked(url);
  if (authorization !== undefined) {
    secret("authorization", authorization);
    for (const { password, username } of parsed(String(reveal(url)))) {
      for (const said of [username, password]) {
        carried.set(said, "authorization").set(decoded(said), "authorization");
      }
    }
  }
  for (const [given, value] of Object.entries(headers ?? {})) {
    const name = given.toLowerCase();
    if (Redacted.isRedacted(value)) {
      secret(name, Redacted.value(value));
      continue;
    }
    for (const word of String(value).split(/\s+/)) {
      if (word.length >= longEnoughForAKey) carried.set(word, name);
    }
  }
  carried.delete("");
  // a server may write it as a part of a URL
  return new Map([
    ...Array.from(carried, ([said, name]) => [encoded(said), name] as const),
    ...carried,
  ]);
};

/**
 * Writes a text without what a request carries. A server may repeat it, and `fetch` quotes a header
 * it cannot send. It is for the texts of one failure, as `withoutUrl` is.
 */
export const withoutCarried = (url: Url | URL, headers: Headers): ((text: string) => string) => {
  const carried = carriedBy(url, headers);
  if (carried.size === 0) return (text) => text;
  const spelled = Array.from(carried.keys())
    .toSorted((a, b) => b.length - a.length)
    .map((said) => literally(said) + (said.length < longEnoughToStandOut ? "(?!\\w)" : ""))
    .join("|");
  const its = new RegExp(spelled, "g");
  return (text) =>
    text.replace(its, (said, at: number) =>
      said.length < longEnoughToStandOut && /\w/.test(text.charAt(at - 1))
        ? said
        : `<redacted:${carried.get(said) ?? carried.get(said.replace(/\\+\//g, "/"))}>`,
    );
};

/** Writes the texts of one failure without the URL, nor what a request to it carries. */
export const without = (url: Url | URL, headers: Headers): ((text: string) => string) => {
  const withoutIt = withoutUrl(url);
  const withoutThem = withoutCarried(url, headers);
  return (text) => withoutThem(withoutIt(text));
};

/** How deep what a server answered is read again. A few kB of brackets are deeper than the stack. */
const deepest = 100;

/**
 * The same for what a server answered, read as JSON or not: every text in it. What is under a
 * hundred levels is left out, and a text says so.
 */
export const throughout =
  (write: (text: string) => string, level = 0) =>
  (body: unknown): unknown => {
    if (typeof body === "string") return write(body);
    if (typeof body !== "object" || body === null) return body;
    if (level === deepest) return `<deeper than ${deepest} levels>`;
    const under = throughout(write, level + 1);
    if (Array.isArray(body)) return body.map(under);
    return Object.fromEntries(
      Object.entries(body).map(([key, value]) => [write(key), under(value)]),
    );
  };

/**
 * What a failure keeps of an error met on the way to a URL: its tag, its code, and what it says
 * without the URL. The error itself is left behind, since it holds the request it was for.
 */
class Kept extends globalThis.Error {
  readonly _tag: string;
  /** What the system calls it, such as `ECONNREFUSED`. */
  declare readonly code?: string | number;
  constructor(tag: string, message: string, code: string | number | undefined, cause: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this._tag = tag;
    if (code !== undefined) this.code = code;
    // as the name of an error is: read, and not listed among its fields
    Object.defineProperty(this, "name", { value: tag });
    // where this copy was made says nothing of the failure
    this.stack = `${tag}: ${message}`;
  }
  toJSON(): unknown {
    return { _tag: this._tag, message: this.message, code: this.code, cause: this.cause };
  }
}

const has = <Key extends string>(value: unknown, key: Key): value is Record<Key, unknown> =>
  typeof value === "object" && value !== null && key in value;

const tagOf = (error: unknown): string => {
  if (has(error, "_tag") && typeof error._tag === "string") return error._tag;
  if (has(error, "name") && typeof error.name === "string") return error.name;
  return typeof error;
};

/** What an error says. One of several attempts says nothing itself: each of them does. */
const messageOf = (error: unknown): string => {
  const said = has(error, "message") && typeof error.message === "string" ? error.message : "";
  return said === "" && has(error, "errors") && Array.isArray(error.errors)
    ? error.errors.map(messageOf).join(", ")
    : said;
};

/**
 * Why a request was not answered, as whoever knows says it: `connect ECONNREFUSED 127.0.0.1:8545`.
 * A runtime says `fetch failed`, and the reason is the last cause of that. The event of a socket has
 * its reason in `error`.
 */
export const whyOf = (error: unknown, level = 0): string => {
  const under = has(error, "cause") ? error.cause : has(error, "error") ? error.error : undefined;
  const cause = under !== undefined && level < depth ? whyOf(under, level + 1) : "";
  return cause === "" ? plainly(typeof error === "string" ? error : messageOf(error)) : cause;
};

/** What Chrome, Safari and Firefox say of a request that has no answer, whatever the reason is. */
const untold = /^(?:Failed to fetch|Load failed|NetworkError when)/;

/** What OpenSSL says, between its numbers and the file it says it in. */
const tls = /:SSL routines:[^:]*:([^:]+):/;

/** The words of a platform that say too little, or too much, in words of ours. */
const plainly = (said: string): string => {
  if (untold.test(said)) {
    return `${said} (a page is told no more: the console of the browser says whether the node was out of reach, or CORS keeps this site from it)`;
  }
  const reason = tls.exec(said)?.[1];
  if (reason === undefined) return said;
  return reason === "wrong version number"
    ? "the server does not speak TLS there: its URL may start with http://, or ws://"
    : `TLS, ${reason}`;
};

const codeOf = (error: unknown): string | number | undefined =>
  has(error, "code") && (typeof error.code === "string" || typeof error.code === "number")
    ? error.code
    : undefined;

// As deep as an error of the platform goes: the client's, the runtime's, the system's.
const depth = 4;

const kept =
  (write: (text: string) => string) =>
  (error: unknown, level = 0): unknown => {
    if (typeof error === "string") return write(error);
    if (error === undefined || level === depth) return undefined;
    return new Kept(
      tagOf(error),
      write(messageOf(error)),
      codeOf(error),
      kept(write)(has(error, "cause") ? error.cause : undefined, level + 1),
    );
  };

/** Bytes in hex, as a node sends them, and as some send a revert: `Reverted 0x…`. */
const bytes = /^(?:Reverted )?0x[\da-f]*$/i;

/** What is written for a text that was a secret, and nothing else. */
const hidden = /^(?:Reverted )?<redacted[^>]*>$/;

/**
 * Writes a text of an answer. Bytes in hex are those of a revert, which nothing may be taken out of,
 * whatever they have in common with a secret. Those that are the secret itself, `0x` and all, are none.
 */
const inAnswer = (write: (text: string) => string) => (text: string) => {
  const written = write(text);
  return bytes.test(text) && !hidden.test(written) ? text : written;
};

/** Whether `write` changes a text of an answer, however deep it is: a node may nest one below any stack. */
const isRepeating = (write: (text: string) => string, answer: unknown): boolean => {
  const left = [answer];
  // what a wallet gives may hold itself
  const seen = new Set<unknown>();
  while (left.length > 0) {
    const one = left.pop();
    if (typeof one === "string") {
      if (write(one) !== one) return true;
    } else if (typeof one === "object" && one !== null && !seen.has(one)) {
      seen.add(one);
      if (!Array.isArray(one)) for (const key of Object.keys(one)) left.push(key);
      for (const value of Object.values(one)) left.push(value);
    }
  }
  return false;
};

/**
 * Writes an answer without the URL, nor what a request to it carries: the answer itself where it
 * repeats nothing of them, and `throughout` where it does. So is one that throws while it is read,
 * which is no node's: a wallet gives objects of its own.
 */
export const cleaning =
  (url: Url | URL, headers?: Headers) =>
  (answer: unknown): unknown => {
    const write = inAnswer(without(url, headers));
    try {
      return isRepeating(write, answer) ? throughout(write)(answer) : answer;
    } catch {
      return answer;
    }
  };

/**
 * Makes the failures of a transport safe to write. A URL holds a key more often than not, so
 * its message is written with the name of the URL, and so is a body the server answered with.
 * Its `cause` is a plain error with the tag, the code and the message of the one that was met.
 * So is every text in the `data` of a node's error: see `inAnswer` for the bytes of a revert.
 *
 * Of a secret URL nothing is left, down to a long piece of its path said alone. A plain one is
 * its host where it is repeated, whole or by its path. A key of it said alone is left. Nothing is
 * left of the user and the password in the URL, nor of a secret header.
 */
export const sealing =
  (url: Url | URL, headers?: Headers): ((error: Error) => Error) =>
  (error) => {
    const write = without(url, headers);
    const keep = kept(write);
    const message = write(error.message);
    if (error._tag === "RpcError") {
      const answered = inAnswer(write);
      // what the node sent, as it classified: only its words are read again
      const { code, data, reason, http } = error;
      const isSecret =
        reason._tag === "ExecutionReverted" &&
        reason.data !== undefined &&
        answered(reason.data) !== reason.data;
      return new RpcError({
        code,
        message,
        ...(data === undefined ? {} : { data: throughout(answered)(data) }),
        reason: isSecret ? { ...reason, data: undefined } : reason,
        ...(http === undefined ? {} : { http }),
      });
    }
    const { reason } = error;
    if (reason._tag === "MalformedResponse") {
      // its message is the start of the body: cut from what is written without the URL, since a
      // key that was cut in two is found no more
      return malformed(throughout(write)(reason.body), error.cause && keep(error.cause));
    }
    return new TransportError({
      // a body is what the server said, which may repeat the path it was asked
      reason: reason._tag === "HttpStatus" ? { ...reason, body: write(reason.body) } : reason,
      message,
      // a failure that had no cause gets none
      ...(error.cause === undefined ? {} : { cause: keep(error.cause) }),
    });
  };
