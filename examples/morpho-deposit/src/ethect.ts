import { Effect, Fiber, Layer, ManagedRuntime, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { useEffect, useMemo, useState } from "react";
import { Block, Connection, Signer, Transport, Wallets } from "@ethect/core";
import { chain } from "./chain.ts";

// The app, read from the bottom up.
const App = Signer.connected().pipe(
  // 4. signs with the connected wallet
  Layer.provideMerge(
    Connection.layer({ initial: Connection.fromCookie(document.cookie) }), // 3. the wallet of the last visit
  ),
  Layer.provideMerge(Wallets.browser), // 2. which wallets are installed
  Layer.provideMerge(Transport.layer(chain)), // 1. the node it reads from
  Layer.provide(FetchHttpClient.layer),
  // Until `Transport.http` sends no trace headers: most nodes refuse a page that sends them.
  Layer.provide(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
);
export type Services = Layer.Success<typeof App>;

const runtime = ManagedRuntime.make(App);

/** Runs an effect that handles its failures: from a click, or for the life of the page. */
export const run = <A>(effect: Effect.Effect<A, never, Services>) => runtime.runFork(effect);

/** Runs an effect while a component is there. Give it the same effect until an input changes. */
function useRun(effect: Effect.Effect<void, never, Services>) {
  useEffect(() => {
    const fiber = run(effect);
    return () => void run(Fiber.interrupt(fiber));
  }, [effect]);
}

/** The latest value of a stream, as React state. */
function useStream<A>(stream: Stream.Stream<A, never, Services>, initial: A): A {
  const [value, setValue] = useState(initial);
  useRun(
    useMemo(() => Stream.runForEach(stream, (next) => Effect.sync(() => setValue(next))), [stream]),
  );
  return value;
}

export const useWallets = () => useStream(Wallets.changes, []);
export const useConnection = () =>
  useStream<Connection.State>(Connection.changes, Connection.fromCookie(document.cookie));

/** What a read gave last, and whether the node answers now. */
export interface Live<A> {
  readonly value?: A;
  readonly offline: boolean;
}

/** Reads at each block. Give it the same effect until an input changes: `useMemo`. */
export function useLive<A, E>(read: Effect.Effect<A, E, Services>): Live<A> {
  const [live, setLive] = useState<Live<A> & { readonly of?: unknown }>({ offline: false });
  useRun(
    useMemo(() => {
      const offline = Effect.sync(() => setLive((last) => ({ ...last, offline: true })));
      return Block.watch.pipe(
        // A page that slept finds every block it missed: the last one is enough.
        Stream.buffer({ capacity: 1, strategy: "sliding" }),
        Stream.mapEffect(() => read),
        Stream.runForEach((value) =>
          Effect.sync(() => setLive({ value, of: read, offline: false })),
        ),
        Effect.catch(() => Effect.andThen(offline, Effect.sleep("2 seconds"))),
        Effect.forever,
      );
    }, [read]),
  );
  // What another read gave, for another account, is not this one's.
  return live.of === read ? live : { offline: live.offline };
}

// The connection is kept in a cookie. The wallet of the last visit is asked again, with no prompt.
run(
  Stream.runForEach(Connection.changes, (state) =>
    Effect.sync(() => {
      document.cookie = Connection.toCookie(state);
    }),
  ),
);
run(Effect.ignore(Connection.reconnect));
