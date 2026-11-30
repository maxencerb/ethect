import { Redacted } from "effect";

/**
 * Where a node is. A plain string says the URL is not a secret. A `Redacted` one (a URL
 * with an API key in it) is never written anywhere: not in a failure, a log or a span.
 */
export type Url = string | Redacted.Redacted<string>;

/** The URL itself, for the one place that connects to it. */
export const reveal = <U extends string | URL>(url: U | Redacted.Redacted<string>): U | string =>
  Redacted.isRedacted(url) ? Redacted.value(url) : url;

/** The URL as a failure names it: a secret one is `<redacted>`, with its label when it has one. */
export const named = (url: Url | URL): string => {
  if (!Redacted.isRedacted(url)) return String(url);
  return url.label === undefined ? "<redacted>" : `<redacted:${url.label}>`;
};
