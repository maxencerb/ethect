/** A wallet of a test: the `Wallet` of this package, on the relay and the store it is given. */
import { Context, Effect, Exit, Fiber, Layer, Scope, Stream } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Address from "@ethect/core/Address";
import { Relay } from "../../src/relay.ts";
import { Wallet } from "../../src/wallet.ts";
import * as App from "./app.ts";
import * as Dapp from "./dapp.ts";
import { memory } from "./ask.ts";
import { alice as checksummed, bob as other, metadata } from "./wallet.ts";

export const alice = Address.makeUnsafe(checksummed);
export const bob = Address.makeUnsafe(other);

/** A wallet that starts on a relay and a store: what a phone does each time it is opened. */
export const open = (
  relay: Relay.Relay["Service"],
  store: KeyValueStore.KeyValueStore,
): Effect.Effect<Wallet.Wallet["Service"], never, Scope.Scope> =>
  Effect.map(
    Layer.build(
      Wallet.onRelay({ metadata }).pipe(
        Layer.provide(Layer.succeed(Relay.Relay)(relay)),
        Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore)(store)),
      ),
    ),
    (context) => Context.get(context, Wallet.Wallet),
  );

/** The next thing a stream of the wallet gives. */
export const next = <A, E, R>(stream: Stream.Stream<A, E, R>) =>
  Stream.runHead(stream).pipe(
    Effect.flatMap((head) =>
      head._tag === "Some" ? Effect.succeed(head.value) : Effect.die("the stream ended"),
    ),
  );

/** Waits for the first session of a wallet to be as a test wants it. */
export const until = (
  wallet: Wallet.Wallet["Service"],
  wanted: (approved: Wallet.Approved) => boolean,
) =>
  wallet.changes.pipe(
    Stream.mapEffect(([one]) => (one === undefined ? Effect.succeed(undefined) : one.get)),
    Stream.filter((approved) => approved !== undefined && wanted(approved)),
    Stream.runHead,
    Effect.asVoid,
  );

/** An app and a wallet in this process, each with a store of its own. */
export const pair = Effect.gen(function* () {
  const app = yield* App.app;
  const store = yield* App.store;
  return { ...app, own: store, wallet: yield* open(app.relay, store) };
});

/** The same, with a session: on mainnet and base, with alice, unless a test says otherwise. */
export const connected = (
  offer: Partial<Wallet.Offer> = {},
  options: Partial<Parameters<typeof App.connected>[1]> = {},
) =>
  Effect.gen(function* () {
    const all = yield* pair;
    const { approval, uri } = yield* all.service.connect({ chains: App.chains, ...options });
    const approving = yield* Effect.forkChild(approval);
    yield* all.wallet.pair(uri);
    const proposal = yield* next(all.wallet.proposals);
    const theirs = yield* proposal.approve({ chains: App.chains, accounts: [alice], ...offer });
    const session = yield* Fiber.join(approving);
    return { ...all, proposal, session, theirs };
  });

/** A wallet with a session with an app of the wire: on mainnet and base, with alice. */
export const reached = (
  offer: Partial<Wallet.Offer> = {},
  proposal: object = Dapp.wishing([1, 8453], Wallet.methods),
  relayOf: (relay: Relay.Relay["Service"]) => Relay.Relay["Service"] = (relay) => relay,
) =>
  Effect.gen(function* () {
    const relay = relayOf(yield* memory);
    const store = yield* App.store;
    // what is closed when the phone is
    const scope = yield* Effect.scope;
    const phone = yield* Scope.fork(scope);
    const wallet = yield* Scope.provide(open(relay, store), phone);
    const shown = yield* Dapp.show(relay, proposal);
    yield* wallet.pair(shown.uri);
    const settling = yield* Effect.forkChild(shown.settle());
    const session = yield* Effect.flatMap(next(wallet.proposals), ({ approve }) =>
      approve({ chains: App.chains, accounts: [alice], ...offer }),
    );
    const app = yield* Fiber.join(settling);
    return { relay, store, wallet, session, app, close: Scope.close(phone, Exit.void) };
  });
