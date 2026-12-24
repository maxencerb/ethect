import { Effect, Fiber, Layer, ManagedRuntime, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { useEffect, useMemo, useState } from "react";
import { Block, Connection, Signer, Transport, Wallets } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import { SafeApp } from "@ethect/core/safe";

const { VITE_RPC_URL, VITE_SAFE_ORIGIN, DEV } = import.meta.env;

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node.
export const chain = DEV ? anvil : mainnet;

/** Reads from the node of the chain. */
const Network = Transport.layer(VITE_RPC_URL ? chain.pipe(Transport.http(VITE_RPC_URL)) : chain);

/** The Safe around the page, when there is one. */
const Around = SafeApp.layer(VITE_SAFE_ORIGIN ? { origins: [VITE_SAFE_ORIGIN] } : {});

/** In a frame, the connection is the one of the Safe: there is nothing to remember. */
const isFramed = window.self !== window.top;
const remembered = (): Connection.State =>
  isFramed ? { status: "disconnected" } : Connection.fromCookie(document.cookie);

/** The Safe, then the wallets of the browser. */
const Wallet = Connection.layer({ initial: remembered() }).pipe(
  Layer.provideMerge(Wallets.all(SafeApp.wallets, Wallets.browser)),
);

const App = Signer.connected().pipe(
  Layer.provideMerge(Wallet),
  Layer.provideMerge(Around),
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

export const useWallets = () => useStream(Wallets.changes, []);
export const useConnection = () => useStream<Connection.State>(Connection.changes, remembered());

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

// The Safe is connected with no click. In a tab, the wallet of the last visit is, with no prompt.
run(
  Effect.gen(function* () {
    yield* Connection.reconnect;
    // A Safe that answers late is connected too.
    yield* Stream.runForEach(places, (place) =>
      place === "safe" ? Effect.ignore(Connection.reconnect) : Effect.void,
    );
  }),
);
if (!isFramed) {
  run(
    Stream.runForEach(Connection.changes, (state) =>
      Effect.sync(() => {
        document.cookie = Connection.toCookie(state);
      }),
    ),
  );
}
