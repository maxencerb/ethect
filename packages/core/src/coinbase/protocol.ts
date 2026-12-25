/**
 * The messages a page and the wallet's popup post to each other.
 *
 * ```text
 * popup   { event: "PopupLoaded", id }
 * page    { requestId, data: { version, sdkName, metadata, preference, location } }     who asks
 * page    { id, correlationId, sender, content, timestamp }                             a request
 *           content   { handshake: { method: "handshake", params: [] } }                in clear, the first one
 *                     { encrypted }   of { action: { method, params }, chainId }
 * popup   { id, requestId, sender, content, timestamp }                                 its answer
 *           content   { encrypted }   of { result: { value } | { error }, data?: { chains?, capabilities? } }
 *                     { failure: { code, message, data } }                              in clear
 * popup   { event: "PopupUnload" }                                                      the window closes
 * ```
 *
 * `sender` is the public key of the side that sends. `data` is what the wallet tells beside its
 * answer: a node for each chain it knows, and what it can do on each.
 *
 * It is what `@base-org/account` 2.6.0 speaks. The popup speaks a second one too, and takes the
 * one the page answers in.
 */
import { Option, Predicate, Redacted, Schema } from "effect";
import type { Sealed } from "./sealing.ts";

/**
 * The name the page gives as that of its SDK: in the address of the popup, and once it is
 * loaded. The wallet counts by it, and shows it to nobody.
 */
const SDK_NAME = "ethect";

/** The release whose messages these are. The popup wants one to be named. */
export const SDK_VERSION = "2.6.0";

/** Who asks, as the popup shows it. */
export interface App {
  readonly name: string;
  readonly icon: string;
  readonly chains: ReadonlyArray<number>;
}

/** Where the page is, without what its query and its fragment may hold. */
const location = () => {
  const here = globalThis.location as Location | undefined;
  return here === undefined ? "" : `${here.origin}${here.pathname}`;
};

/** The address the popup is opened at. */
export const address = (url: URL): URL => {
  const opened = new URL(url);
  const origin = (globalThis.location as Location | undefined)?.origin;
  const query = { sdkName: SDK_NAME, sdkVersion: SDK_VERSION, ...(origin && { origin }) };
  for (const [name, value] of Object.entries(query)) opened.searchParams.set(name, value);
  return opened;
};

/** Who asks: the answer to `PopupLoaded`. */
export const introduction = (requestId: string, app: App) => ({
  requestId,
  data: {
    version: SDK_VERSION,
    sdkName: SDK_NAME,
    metadata: { appName: app.name, appLogoUrl: app.icon, appChainIds: app.chains },
    preference: {},
    location: location(),
  },
});

/** What a request holds: the handshake, or a request sealed for the wallet. */
export type Content =
  | { readonly handshake: { readonly method: "handshake"; readonly params: ReadonlyArray<never> } }
  | { readonly encrypted: Sealed };

export const handshake: Content = { handshake: { method: "handshake", params: [] } };

/** A request, ready to be posted. */
export const request = (id: string, sender: string, content: Content, now: number) => ({
  id,
  correlationId: crypto.randomUUID(),
  sender,
  content,
  timestamp: new Date(now),
});

const isEvent = (event: string) => Schema.is(Schema.Struct({ event: Schema.Literal(event) }));

/** The window closes. */
export const isUnload = isEvent("PopupUnload");

/** The window is there, and waits to know who asks. */
export const isLoaded = Schema.is(
  Schema.Struct({ event: Schema.Literal("PopupLoaded"), id: Schema.String }),
);

/** What a message is, once it is sealed. */
export const sealed = Schema.Struct({
  iv: Schema.instanceOf(Uint8Array<ArrayBuffer>),
  cipherText: Schema.instanceOf(ArrayBuffer),
});

const Answer = Schema.Struct({
  requestId: Schema.String,
  sender: Schema.String,
  content: Schema.Union([
    Schema.Struct({ failure: Schema.Unknown }),
    Schema.Struct({ encrypted: sealed }),
  ]),
});
/** An answer, as it was posted. */
export type Answer = typeof Answer.Type;
const answered = Schema.decodeUnknownOption(Answer);

/** The request a message answers, and the answer when it can be read. */
export const answer = (
  message: unknown,
): { readonly to: string; readonly answer: Option.Option<Answer> } | undefined =>
  Predicate.hasProperty(message, "requestId") && Predicate.isString(message.requestId)
    ? { to: message.requestId, answer: answered(message) }
    : undefined;

/** What an answer says once it is opened. */
export const opened = Schema.decodeUnknownOption(
  Schema.Struct({
    result: Schema.Union([
      Schema.Struct({ error: Schema.Unknown }),
      Schema.Struct({ value: Schema.optionalKey(Schema.Unknown) }),
    ]),
    data: Schema.optionalKey(Schema.Unknown),
  }),
);

const fields = (value: unknown, key: string): Readonly<Record<string, unknown>> | undefined => {
  const field = Predicate.hasProperty(value, key) ? value[key] : undefined;
  return Predicate.isObject(field) ? field : undefined;
};

/**
 * What the wallet tells beside its answer: the nodes it names, and what it can do. What cannot be
 * read is left out, one chain at a time. The answer may be the hash of a payment, and stands.
 */
export const told = (data: unknown) => {
  const chains = fields(data, "chains");
  const capabilities = fields(data, "capabilities");
  return {
    ...(chains && {
      chains: Object.entries(chains).flatMap(([key, url]) => {
        const id = Number(key);
        return Number.isSafeInteger(id) && Predicate.isString(url)
          ? // the URL may hold a key of the wallet's own
            [{ id, url: Redacted.make(url) }]
          : [];
      }),
    }),
    ...(capabilities && { capabilities }),
  };
};
