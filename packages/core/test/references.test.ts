import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Block, Call, Ev, Tx } from "../src/index.ts";

describe("references", () => {
  it.effect("have a default, so a program provides one only to replace it", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Block.Interval, "auto");
      // the reader that merges reads into multicalls: it can take several at once
      assert.isFunction((yield* Call.Reader).callMany);
      assert.isFunction((yield* Tx.Broadcast).send);
      assert.isFunction((yield* Ev.Source).logs);
    }),
  );

  it.effect("are replaced for what is inside", () =>
    Effect.gen(function* () {
      const polled = Effect.provideService(Ev.Source, Ev.polling);
      assert.strictEqual(yield* polled(Effect.service(Ev.Source)), Ev.polling);
      const every = Effect.provideService(Block.Interval, "2 seconds");
      assert.strictEqual(yield* every(Effect.service(Block.Interval)), "2 seconds");
    }),
  );
});
