import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import { DateTime, Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import type * as Chain from "@ethect/core/Chain";
import * as Transport from "@ethect/core/Transport";
import * as Wallets from "@ethect/core/Wallets";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { base, chains, mainnet, metadata, optimism } from "../harness/app.ts";
import { memory, requested } from "../harness/ask.ts";
import * as LiveRelay from "../harness/liveRelay.ts";
import { approving, scan } from "../harness/wallet.ts";

describe("WalletConnect.layer", () => {
  it.effect("gives the relay too: a page says that the network is away", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      yield* Effect.gen(function* () {
        const seen: Array<Relay.State> = [];
        yield* Relay.changes.pipe(
          Stream.runForEach((state) => Effect.sync(() => void seen.push(state))),
          Effect.forkScoped,
        );
        /** The tabs speak in their own time, and not on the clock of a test. */
        const until = (tag: Relay.State["_tag"]) =>
          Effect.promise(() => vi.waitUntil(() => seen.at(-1)?._tag === tag, { interval: 1 }));
        yield* until("Idle");
        assert.lengthOf(live.dialed, 0);
        yield* WalletConnect.connect();
        yield* until("Connected");
        yield* TestClock.adjust("10 seconds");
        live.unreachable = true;
        live.drop();
        yield* until("Away");
        assert.deepInclude(seen.at(-1), {
          since: DateTime.makeUnsafe(LiveRelay.START + 10_000),
        });
      }).pipe(
        Effect.provide(
          WalletConnect.layer({ projectId: "abc", metadata, chains }).pipe(
            Layer.provide([live.layer, KeyValueStore.layerMemory]),
          ),
        ),
      );
    }),
  );
});

/** The chains of an app, each with a node that is asked nothing. */
const nodes = (all: ReadonlyArray<Chain.Chain>) =>
  Transport.chains(
    all.map(
      Transport.fromLayer(
        Layer.succeed(Transport.Transport)({ request: () => Effect.die("a node was asked") }),
      ),
    ),
  );

describe("WalletConnect with no `chains`", () => {
  /** An app that has said its chains once, to `Transport.chains`. */
  const app = (relay: Relay.Relay["Service"], all: ReadonlyArray<Chain.Chain>) =>
    WalletConnect.wallets.pipe(
      Layer.provideMerge(WalletConnect.onRelay({ metadata })),
      Layer.provide([nodes(all), Layer.succeed(Relay.Relay)(relay), KeyValueStore.layerMemory]),
    );

  it.effect("asks a wallet for those of `Transport.chains`, in their order", () =>
    Effect.gen(function* () {
      const relay = yield* memory;
      yield* Effect.gen(function* () {
        const { approval, uri } = yield* WalletConnect.connect();
        const proposal = yield* scan(relay, uri);
        assert.deepStrictEqual(proposal.params["optionalNamespaces"].eip155.chains, [
          "eip155:8453",
          "eip155:10",
          "eip155:1",
        ]);
        yield* proposal.approve({ namespaces: approving([1, 10]) });
        const session = yield* approval;
        // the first of the app that the wallet approved
        assert.strictEqual(yield* requested(session, { method: "eth_chainId" }), "0xa");
      }).pipe(Effect.provide(app(relay, [base, optimism, mainnet])));
    }),
  );

  it.effect("makes no code for an app that has none, and says why", () =>
    Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const error = yield* Effect.flip(WalletConnect.connect());
        assert(error._tag === "WalletConnectError");
        assert.deepStrictEqual(error.reason, { _tag: "InvalidOption" });
        assert.include(error.message, "Transport.chains");
        // one that the program names is asked for all the same
        assert.isDefined((yield* WalletConnect.connect({ chains: [base] })).uri);
        const [entry] = yield* Wallets.get;
        const refused = yield* Effect.flip(
          requested(yield* entry!.provider, { method: "eth_chainId" }),
        );
        assert.strictEqual(refused.code, 4900);
        // and it is no wallet that is away: the program is wrong
        const connecting = yield* Effect.flip(
          requested(yield* entry!.provider, { method: "eth_requestAccounts" }),
        );
        assert.strictEqual(connecting.code, -32602);
      }).pipe(Effect.provide(app(yield* memory, [])));
    }),
  );
});
