import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { vi } from "vite-plus/test";
import { Block, Call, Ev, Tx } from "../src/index.ts";

describe("references", () => {
  it.effect(
    "Block.Interval, Tx.Broadcast and Ev.Source have a default; the reader is the one a layer gives",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(yield* Block.Interval, "auto");
        // the reader has none: a layer gives it. The one that merges reads into multicalls
        // takes each through `call`, the calls of a `Call.all` too: they join the wave
        const reader = yield* Effect.provide(Effect.service(Call.Reader), Call.batching());
        assert.isFunction(reader.call);
        assert.isUndefined(reader.callMany);
        assert.isFunction((yield* Tx.Broadcast).send);
        assert.isFunction((yield* Ev.Source).logs);
      }),
  );

  // The type of a reference is declared in the file of its module, and so is its name: the
  // module reads the value from the file that makes it, when the module loads. Each pair is
  // loaded here file first, the order in which a file that imported its module would find
  // it not ready.
  it("are the values their own files make, whichever of the two loads first", async () => {
    const pairs = [
      ["Reader", () => import("../src/call/Reader.ts"), () => import("../src/call/Call.ts")],
      ["Source", () => import("../src/events/Source.ts"), () => import("../src/contract/Ev.ts")],
      [
        "Broadcast",
        () => import("../src/signer/local/broadcast.ts"),
        () => import("../src/tx/Tx.ts"),
      ],
      [
        "Nonces",
        () => import("../src/signer/local/nonces.ts"),
        () => import("../src/signer/Signer.ts"),
      ],
    ] as const;
    for (const [name, file, module] of pairs) {
      vi.resetModules();
      const made: Record<string, unknown> = await file();
      const given: Record<string, unknown> = await module();
      assert.isDefined(made[name], name);
      assert.strictEqual(given[name], made[name], name);
    }
  });

  it.effect("are replaced for what is inside", () =>
    Effect.gen(function* () {
      const polled = Effect.provideService(Ev.Source, Ev.polling);
      assert.strictEqual(yield* polled(Effect.service(Ev.Source)), Ev.polling);
      const every = Effect.provideService(Block.Interval, "2 seconds");
      assert.strictEqual(yield* every(Effect.service(Block.Interval)), "2 seconds");
    }),
  );
});
