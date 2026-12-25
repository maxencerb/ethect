import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import { DateTime, Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { chains, metadata } from "../harness/app.ts";
import * as LiveRelay from "../harness/liveRelay.ts";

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
