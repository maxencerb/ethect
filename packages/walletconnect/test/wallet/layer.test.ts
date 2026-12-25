import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import { DateTime, Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Keys from "../../src/protocol/keys.ts";
import * as Uri from "../../src/protocol/uri.ts";
import { Relay } from "../../src/relay.ts";
import { Wallet } from "../../src/wallet.ts";
import { metadata } from "../harness/app.ts";
import * as LiveRelay from "../harness/liveRelay.ts";

describe("Wallet.layer", () => {
  it.effect("gives the relay too: a page says that the network is away", () =>
    Effect.gen(function* () {
      const live = yield* LiveRelay.make;
      const store = yield* Effect.provide(KeyValueStore.KeyValueStore, KeyValueStore.layerMemory);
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
        // the code of an app that does not answer: the wallet listens for it
        const key = yield* Keys.random;
        const expiry = LiveRelay.START / 1000 + 300;
        yield* Effect.forkScoped(
          Effect.ignore(Wallet.pair(Uri.write({ topic: Keys.topicOf(key), key, expiry }))),
        );
        yield* until("Connected");
        yield* TestClock.adjust("5 seconds");
        live.unreachable = true;
        live.drop();
        yield* until("Away");
        assert.deepInclude(seen.at(-1), {
          since: DateTime.makeUnsafe(LiveRelay.START + 5000),
        });
      }).pipe(
        Effect.provide(
          Wallet.layer({ projectId: "abc", metadata }).pipe(
            Layer.provide([live.layer, Layer.succeed(KeyValueStore.KeyValueStore)(store)]),
          ),
        ),
      );
      // under another name, the sessions that wallets have would hear nothing more
      assert.isDefined(yield* store.get("walletconnect/wallet/relay"));
    }),
  );
});
