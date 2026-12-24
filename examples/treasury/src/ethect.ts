import { type Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { Connection, Signer, Transport, Wallets } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import { SafeApp, SafeQueue } from "@ethect/core/safe";

const { VITE_RPC_URL, VITE_SAFE_ORIGIN, VITE_SAFE_SERVICE, DEV } = import.meta.env;

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node: when it
// says nothing for ten seconds, it does not answer.
export const chain = DEV ? anvil : mainnet;

/** Reads from the node of the chain. */
const Network = Transport.layer(
  VITE_RPC_URL ? chain.pipe(Transport.http(VITE_RPC_URL, { timeout: "10 seconds" })) : chain,
);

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

export const isFramed = window.self !== window.top;
/** What the page shows first. In a frame there is nothing to remember: the Safe is asked. */
export const firstConnection: Connection.State = isFramed
  ? { status: "disconnected" }
  : Connection.fromCookie(document.cookie);
