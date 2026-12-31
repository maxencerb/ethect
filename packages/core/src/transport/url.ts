/** What the URL of a node is, how it is named, and how a request goes to it. */
import { Redacted } from "effect";
import type { HttpOptions, Url } from "./Transport.ts";

// Declared in the file of its module, `Transport`.
export type { Url } from "./Transport.ts";

/** The URL itself, for the one place that connects to it. */
export const reveal = <U extends string | URL>(url: U | Redacted.Redacted<string>): U | string =>
  Redacted.isRedacted(url) ? Redacted.value(url) : url;

/** The URL a text is, or none. */
export const parsed = (url: string): ReadonlyArray<URL> => {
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
export const decoded = attempted(decodeURIComponent);
export const encoded = attempted(encodeURIComponent);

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

/** The headers a program gives. */
export type Headers = HttpOptions["headers"];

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
