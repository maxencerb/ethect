import { Redacted } from "effect";
import { RpcError } from "../errors/RpcError.ts";
import { TransportError } from "../errors/TransportError.ts";
import type { Error } from "./service.ts";
import type { Url } from "./Transport.ts";

// Declared in the file of its module, `Transport`.
export type { Url } from "./Transport.ts";

/** The URL itself, for the one place that connects to it. */
export const reveal = <U extends string | URL>(url: U | Redacted.Redacted<string>): U | string =>
  Redacted.isRedacted(url) ? Redacted.value(url) : url;

const parsed = (url: string): ReadonlyArray<URL> => {
  try {
    // in a page, `/rpc` is on the host of the page
    return [new URL(url, globalThis.location?.href)];
  } catch {
    return [];
  }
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

// A key is long. A shorter piece of a path or of a query (`v2`, `rpc`) is a word of any text.
const longEnoughForAKey = 8;

/**
 * Every way a URL may be written in a text: as it was given, as a URL parser writes it, and
 * each part of it that can hold a key. A key is in the path with most providers, and in the
 * host or the query with others. A server may repeat the key alone: a long piece of the path
 * or of the query is one more spelling.
 */
const spellings = (url: string): ReadonlyArray<string> =>
  [
    url,
    ...parsed(url).flatMap((parts) => [
      parts.href,
      parts.host,
      parts.hostname,
      parts.username,
      parts.password,
      parts.pathname + parts.search,
      parts.pathname,
      parts.search,
      ...[...parts.pathname.split("/"), ...parts.searchParams.values()].filter(
        (piece) => piece.length >= longEnoughForAKey,
      ),
    ]),
  ]
    // "/" and "" are parts of every URL, and say nothing of this one
    .filter((spelling) => spelling.length > 1)
    .toSorted((a, b) => b.length - a.length);

const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The ways to write a URL that is no secret, whose name is its host: whole, and by its path
 * and its query. A piece of them (`ethereum`) is a word of any text.
 */
const wholeSpellings = (url: string): ReadonlyArray<string> =>
  [
    url,
    ...parsed(url).flatMap((parts) => [
      parts.href,
      ...[parts.pathname + parts.search, parts.pathname, parts.search].filter(
        (piece) => piece.length >= longEnoughForAKey,
      ),
    ]),
  ]
    .filter((spelling) => spelling !== "")
    .toSorted((a, b) => b.length - a.length);

/**
 * Writes a text without a URL: wherever it is spelled, there is its name. A secret URL is
 * unwrapped for the time of the writing, and not kept.
 */
const withoutUrl =
  (url: Url | URL) =>
  (text: string): string => {
    const spelled = (
      Redacted.isRedacted(url) ? spellings(Redacted.value(url)) : wholeSpellings(String(url))
    ).map(literally);
    return spelled.length === 0
      ? text
      : text.replace(new RegExp(spelled.join("|"), "g"), named(url));
  };

/** The same for what a server answered, read as JSON or not: every text in it. */
const throughout =
  (write: (text: string) => string) =>
  (body: unknown): unknown => {
    if (typeof body === "string") return write(body);
    if (Array.isArray(body)) return body.map(throughout(write));
    if (typeof body !== "object" || body === null) return body;
    return Object.fromEntries(
      Object.entries(body).map(([key, value]) => [write(key), throughout(write)(value)]),
    );
  };

/**
 * What a failure keeps of an error met on the way to a URL: its tag, and what it says without
 * the URL. The error itself is left behind, since it holds the request it was for.
 */
class Kept extends globalThis.Error {
  readonly _tag: string;
  constructor(tag: string, message: string, cause: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this._tag = tag;
    // as the name of an error is: read, and not listed among its fields
    Object.defineProperty(this, "name", { value: tag });
    // where this copy was made says nothing of the failure
    this.stack = `${tag}: ${message}`;
  }
  toJSON(): unknown {
    return { _tag: this._tag, message: this.message, cause: this.cause };
  }
}

const has = <Key extends string>(value: unknown, key: Key): value is Record<Key, unknown> =>
  typeof value === "object" && value !== null && key in value;

const tagOf = (error: unknown): string => {
  if (has(error, "_tag") && typeof error._tag === "string") return error._tag;
  if (has(error, "name") && typeof error.name === "string") return error.name;
  return typeof error;
};

const messageOf = (error: unknown): string => {
  if (has(error, "message") && typeof error.message === "string") return error.message;
  return typeof error === "string" ? error : "";
};

// As deep as an error of the platform goes: the client's, the runtime's, the system's.
const depth = 4;

const kept =
  (write: (text: string) => string) =>
  (error: unknown, level = 0): unknown =>
    error === undefined || level === depth
      ? undefined
      : new Kept(
          tagOf(error),
          write(messageOf(error)),
          kept(write)(has(error, "cause") ? error.cause : undefined, level + 1),
        );

/**
 * Makes the failures of a transport safe to write. A URL holds a key more often than not, so
 * none is left in a failure: its message is written with the name of the URL, and so is a body
 * the server answered with. Its `cause` is a plain error with the tag and the message of the one that was met.
 * The `data` of a node's error is the one thing passed on untouched: it is the bytes of a
 * revert, which no text may be taken out of.
 *
 * Of a secret URL nothing is left, down to a long piece of its path said alone. Of a plain one
 * the host is, which is its name.
 */
export const sealing = (url: Url | URL): ((error: Error) => Error) => {
  const write = withoutUrl(url);
  const keep = kept(write);
  return (error) => {
    const message = write(error.message);
    if (error._tag === "RpcError") {
      // what the node sent, as it classified: only its words are read again
      return new RpcError({ code: error.code, message, data: error.data, reason: error.reason });
    }
    const { reason } = error;
    return new TransportError({
      // a body is what the server said, which may repeat the path it was asked
      reason:
        reason._tag === "HttpStatus"
          ? { ...reason, body: write(reason.body) }
          : reason._tag === "MalformedResponse"
            ? { ...reason, body: throughout(write)(reason.body) }
            : reason,
      message,
      // a failure that had no cause gets none
      ...(error.cause === undefined ? {} : { cause: keep(error.cause) }),
    });
  };
};
