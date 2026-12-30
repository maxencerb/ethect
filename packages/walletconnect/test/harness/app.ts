/** An app of a test, and the store it keeps its sessions in. */
import { Context, Effect, Layer, type Scope } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { base, mainnet, optimism } from "@ethect/core/chains";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import * as TestWallet from "./wallet.ts";

export const metadata: WalletConnect.Metadata = {
  name: "Test dapp",
  description: "",
  url: "https://example.com",
  icons: [],
};

export const chains = [mainnet, base] as const;
export { base, mainnet, optimism };

/** A store of this process, which stays when a layer that uses it is gone. */
export const store = Effect.map(Effect.scoped(Layer.build(KeyValueStore.layerMemory)), (context) =>
  Context.get(context, KeyValueStore.KeyValueStore),
);

/** An app that starts on a relay and a store: what a page is, from its load to its close. */
export const start = (
  relay: Relay.Relay["Service"],
  store: KeyValueStore.KeyValueStore,
  options: WalletConnect.ConnectOptions = {},
): Effect.Effect<WalletConnect.WalletConnect["Service"], never, Scope.Scope> =>
  Effect.map(
    Layer.build(
      WalletConnect.onRelay({ metadata, chains, ...options }).pipe(
        Layer.provide(Layer.succeed(Relay.Relay)(relay)),
        Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore)(store)),
      ),
    ),
    (context) => Context.get(context, WalletConnect.WalletConnect),
  );

/** An app and a relay in this process. */
export const app = Effect.gen(function* () {
  const relay = Context.get(yield* Layer.build(Relay.memory), Relay.Relay);
  const kept = yield* store;
  return { relay, store: kept, service: yield* start(relay, kept) };
});

/** The same, with a session: on mainnet and base, with alice, unless a test says otherwise. */
export const connected = (
  settle: Parameters<TestWallet.Proposal["approve"]>[0] = {
    namespaces: TestWallet.approving([1, 8453]),
  },
  options: WalletConnect.ConnectOptions = {},
) =>
  Effect.gen(function* () {
    const { relay, service, store } = yield* app;
    const { approval, uri } = yield* service.connect(options);
    const proposal = yield* TestWallet.scan(relay, uri);
    const wallet = yield* proposal.approve(settle);
    const session = yield* approval;
    yield* Effect.orDie(wallet.settled);
    return { relay, service, store, proposal, wallet, session };
  });

/** A store with what another one holds now. */
export const copyOf = (held: KeyValueStore.KeyValueStore) =>
  Effect.gen(function* () {
    const copy = yield* store;
    for (const key of yield* held.keys) yield* copy.set(key, (yield* held.get(key))!);
    return copy;
  }).pipe(Effect.orDie);
