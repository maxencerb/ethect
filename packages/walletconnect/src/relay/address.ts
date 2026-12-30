import { Redacted } from "effect";

/** Where a relay is. A `Redacted` one is a secret: no failure names it. */
export type Url = string | Redacted.Redacted<string>;

const parsed = (url: Url): URL | undefined => {
  try {
    return new URL(Redacted.isRedacted(url) ? Redacted.value(url) : url);
  } catch {
    return undefined;
  }
};

/**
 * The relay as a message names it: its host, and nothing of a secret URL. What is no URL is not
 * repeated: nobody knows what is in it.
 */
export const nameOf = (url: Url): string =>
  Redacted.isRedacted(url) ? "<redacted>" : (parsed(url)?.host ?? "at an invalid URL");

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** Shorter than this, a part of a URL is a word of any text, and no key. */
const longEnoughForAKey = 8;

/**
 * Writes what a relay says without what it was asked with, which it may repeat: the token, the id of
 * the project, and each part of a secret URL that may hold a key.
 */
export const withoutSecrets = (url: Url, projectId = ""): ((said: string) => string) => {
  const token = /eyJ[\w-]+(?:\.[\w-]+)+/g;
  return (said) => {
    const address = Redacted.isRedacted(url) ? parsed(url) : undefined;
    const parts =
      address === undefined
        ? []
        : [
            address.href,
            address.host,
            address.pathname,
            address.username,
            address.password,
            ...address.hostname.split("."),
            ...address.pathname.split("/"),
            ...address.searchParams.values(),
          ];
    return [projectId, ...parts]
      .flatMap((part) => [part, decoded(part), encodeURIComponent(part)])
      .filter((part) => part.length >= longEnoughForAKey)
      .toSorted((a, b) => b.length - a.length)
      .reduce(
        (text, part) => text.replaceAll(part, "<redacted>"),
        said.replace(token, "<redacted>"),
      );
  };
};

/** The host of a relay, with its port. That of a `Redacted` one is a secret too. */
export const hostOf = (url: Url): string => parsed(url)?.host ?? "";

/** The relay as a token names it: its URL with no query and no slash at the end. */
export const audienceOf = (url: Url): string | undefined => {
  const address = parsed(url);
  return address === undefined
    ? undefined
    : `${address.origin}${address.pathname}`.replace(/\/$/, "");
};

/** The URL a socket is opened at. */
export const dialed = (
  url: Url,
  query: { readonly auth: string; readonly projectId: string | undefined },
): string => {
  const address = parsed(url)!;
  address.searchParams.set("auth", query.auth);
  if (query.projectId !== undefined) address.searchParams.set("projectId", query.projectId);
  // a refusal then comes with its reason, as the code of a close, and not as a socket that
  // does not open
  address.searchParams.set("useOnCloseEvent", "true");
  return address.href;
};
