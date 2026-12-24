import { Effect, Fiber, Layer, ManagedRuntime, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { useEffect, useMemo, useState } from "react";
import { Block, Connection, Signer, Transport, Wallets } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import { SafeApp, SafeQueue } from "@ethect/core/safe";

const { VITE_RPC_URL, VITE_SAFE_ORIGIN, VITE_SAFE_SERVICE, DEV } = import.meta.env;

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node.
export const chain = DEV ? anvil : mainnet;

/** Reads from the node of the chain. */
const Network = Transport.layer(VITE_RPC_URL ? chain.pipe(Transport.http(VITE_RPC_URL)) : chain);

/** The Safe around the page, when there is one. */
const Around = SafeApp.layer(VITE_SAFE_ORIGIN ? { origins: [VITE_SAFE_ORIGIN] } : {});

/** What waits for the owners of a Safe. */
const Waiting = SafeQueue.layer(VITE_SAFE_SERVICE ? { url: VITE_SAFE_SERVICE } : {});

const App = Signer.connected().pipe(
  // The Safe is connected with no click. In a tab, the wallet of the last visit is, with no prompt.
  Layer.provideMerge(Connection.remembered()),
  Layer.provideMerge(Wallets.all(SafeApp.wallets, Wallets.browser)),
  Layer.provideMerge(Around),
  Layer.provideMerge(Waiting),
  Layer.provideMerge(Ens.layer()),
  Layer.provideMerge(Network),
  Layer.provideMerge(FetchHttpClient.layer),
);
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
export function useStream<A>(stream: Stream.Stream<A, never, Services>, initial: A): A {
  const [value, setValue] = useState(initial);
  useRun(
    useMemo(() => Stream.runForEach(stream, (next) => Effect.sync(() => setValue(next))), [stream]),
  );
  return value;
}

const isFramed = window.self !== window.top;
/** What the page shows first. In a frame there is nothing to remember: the Safe is asked. */
const first: Connection.State = isFramed
  ? { status: "disconnected" }
  : Connection.fromCookie(document.cookie);

export const useWallets = () => useStream(Wallets.changes, []);
export const useConnection = () => useStream(Connection.changes, first);

/** Where the page is open: in Safe{Wallet}, in a tab, or in the frame of another site. */
export type Place = "asking" | "safe" | "tab" | "frame";
const places = Stream.unwrap(SafeApp.SafeApp.use((app) => Effect.succeed(app.changes))).pipe(
  Stream.map((around): Place => (around !== "other" ? around : isFramed ? "frame" : "tab")),
);
export const usePlace = () => useStream(places, isFramed ? "asking" : "tab");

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
