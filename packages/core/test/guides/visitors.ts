import { Effect, Layer, ManagedRuntime, Option, Redacted } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { base, mainnet } from "../../src/chains.ts";
import { Ens } from "../../src/ens.ts";
import { Call, Connection, Transport, Wallets } from "../../src/index.ts";

// `server.ts` of the guide `guides/ssr`, as the page has it, but for its nodes: their URLs come
// from the test, and their HTTP client can be one it wrote.

/** The client of the page. A name can lead to a server that its owner chose: no redirect is followed. */
export const Client = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit)({ redirect: "error" })),
);

// 1. As long as the server: its nodes, and the names, on the same mainnet.
const Nodes = (urls: Urls) =>
  Ens.layer().pipe(
    Layer.provide(Transport.fromChains(mainnet)),
    Layer.provideMerge(
      Transport.chains([
        mainnet.pipe(Transport.http(Redacted.make(urls.mainnet))),
        base.pipe(Transport.http(urls.base)),
      ]),
    ),
  );

// 2. As long as a request: its visitor. The cookie is the state, and there is no wallet.
const Visitor = (cookies: string | null) =>
  Connection.layer({ initial: Connection.fromCookie(cookies) }).pipe(
    Layer.provideMerge(Wallets.of([])),
  );

/** What the page can do without: a second to answer, and no failure stops the page. */
const optional = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  read.pipe(
    Effect.timeout("1 second"),
    Effect.orElseSucceed(() => undefined),
  );

// The account of the cookie, its name and what it holds, or nothing.
const header = Effect.gen(function* () {
  const state = yield* Connection.get;
  const account = state.status === "reconnecting" ? state.accounts[0] : undefined;
  if (account === undefined) return undefined;
  const [name, onMainnet, onBase] = yield* Effect.all(
    [
      optional(Ens.name(account)),
      optional(Call.balance(account).pipe(Transport.on(mainnet))),
      optional(Call.balance(account).pipe(Transport.on(base))),
    ],
    { concurrency: "unbounded" },
  );
  return { account, name: name && Option.getOrUndefined(name), onMainnet, onBase };
});

/** Where the nodes of a server are. */
export interface Urls {
  readonly mainnet: string;
  readonly base: string;
}

/** `load`, on a server that started: its runtime is made once, and stops with the test. */
export const server = Effect.fnUntraced(function* (
  urls: Urls,
  client: Layer.Layer<HttpClient.HttpClient> = Client,
) {
  const runtime = ManagedRuntime.make(Nodes(urls).pipe(Layer.provideMerge(client)));
  yield* Effect.addFinalizer(() => runtime.disposeEffect);
  return {
    runtime,
    load: (request: Request) =>
      runtime.runPromise(header.pipe(Effect.provide(Visitor(request.headers.get("cookie")))), {
        signal: request.signal,
      }),
  };
});
