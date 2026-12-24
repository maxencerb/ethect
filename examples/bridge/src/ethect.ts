import { Effect, Fiber, Layer, ManagedRuntime, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { useEffect, useMemo, useState } from "react";
import { Block, type Chain, Connection, Signer, Transport, Wallets } from "@ethect/core";
import { ethereum, l2 } from "./chains.ts";

/** A chain at your node, or at its public one. */
const at = (chain: Chain.Chain, url: string | undefined) =>
  chain.pipe(Transport.http(url || chain.rpc.http[0]!));

// A bridge is between two chains, each with its node.
const Network = Transport.chains([
  at(ethereum, import.meta.env["VITE_ETHEREUM_RPC_URL"]),
  at(l2, import.meta.env["VITE_L2_RPC_URL"]),
]).pipe(
  Layer.provide(FetchHttpClient.layer),
  // A person does not look at a page that says nothing for thirty seconds.
  Layer.merge(Layer.succeed(Transport.Timeout, "10 seconds")),
);

/** The wallets that are installed, and the one of the last visit. */
const Wallet = Connection.layer({ initial: Connection.fromCookie(document.cookie) }).pipe(
  Layer.provideMerge(Wallets.browser),
);

const App = Signer.connected().pipe(Layer.provideMerge(Wallet), Layer.provideMerge(Network));
export type Services = Layer.Success<typeof App>;

const runtime = ManagedRuntime.make(App);

/** Runs an effect that handles its failures: from a click, or for the life of the page. */
export const run = <A>(effect: Effect.Effect<A, never, Services>) => runtime.runFork(effect);

/** Runs an effect while a component is there. Give it the same effect until an input changes. */
export function useRun(effect: Effect.Effect<void, never, Services>) {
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

/** Reads at each block of a chain. Give it the same effect until an input changes: `useMemo`. */
export function useLive<A, E>(
  chain: Chain.Chain,
  read: Effect.Effect<A, E, Services | Transport.Transport>,
): Live<A> {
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
        Transport.on(chain),
        Effect.catch(() => Effect.andThen(offline, Effect.sleep("2 seconds"))),
        Effect.forever,
      );
    }, [chain, read]),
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
