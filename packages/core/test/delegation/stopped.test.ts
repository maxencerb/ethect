import { assert, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import * as Turns from "../../src/delegation/turns.ts";
import type { Address, Tx } from "../../src/index.ts";
import * as Counter from "../../src/signer/local/counter.ts";
import { cut } from "../harness/cut.ts";
import * as MockPool from "../harness/mockPool.ts";
import { alice, ANVIL } from "../signer/local/kit.ts";

const change = { delegate: `0x${"c0".repeat(20)}` as Address.Address, index: 0, nonce: undefined };

it.effect(
  "a batch whose server stopped it holds no change of the code, nor what is after that",
  () =>
    Effect.gen(function* () {
      const counter = yield* Counter.of(alice.address, ANVIL);
      const answer = Deferred.makeUnsafe<void>();
      const out: Array<string> = [];
      const goes = (name: string) =>
        Effect.sync(() => {
          out.push(name);
          return { _tag: "Transactions" } as Tx.Pending;
        });
      yield* cut(Turns.running(counter, Effect.andThen(Deferred.await(answer), goes("stopped"))));
      const slow = Effect.andThen(Effect.sleep("1 minute"), goes("slow"));
      const others = [
        yield* Effect.forkChild(Turns.running(counter, slow)),
        yield* Effect.forkChild(Turns.changing(counter, change, goes("change"))),
        yield* Effect.forkChild(Turns.running(counter, goes("after"))),
      ];
      yield* TestClock.adjust("59 seconds");
      assert.deepStrictEqual(out, []);
      yield* TestClock.adjust("1 second");
      yield* Effect.forEach(others, Fiber.join);
      yield* Deferred.succeed(answer, undefined);
      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(out, ["slow", "change", "after"]);
    }).pipe(MockPool.make().provide),
);
