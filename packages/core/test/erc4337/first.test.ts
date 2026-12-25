import { assert, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import * as First from "../../src/erc4337/account/first.ts";
import type { Address } from "../../src/index.ts";
import { cut } from "../harness/cut.ts";

const factory = `0x${"fa".repeat(20)}` as Address.Address;

it.effect("a first operation whose server stopped it holds no later one, and never goes on", () =>
  Effect.gen(function* () {
    const first = First.make({
      read: Effect.succeed({ factory, factoryData: "0x" }),
      stays: true,
      ended: () => Effect.never,
      refused: () => false,
      away: () => {},
    });
    const signature = Deferred.makeUnsafe<void>();
    const sent: Array<string> = [];
    const send = (name: string, signs: Effect.Effect<void>) =>
      first.inTurn(() =>
        Effect.andThen(
          signs,
          Effect.sync(() => sent.push(name)),
        ),
      );
    yield* cut(send("stopped", Deferred.await(signature)));
    const next = yield* Effect.forkChild(send("next", Effect.void));
    yield* TestClock.adjust("8 seconds");
    yield* Fiber.join(next);
    yield* Deferred.succeed(signature, undefined);
    yield* TestClock.adjust("1 minute");
    assert.deepStrictEqual(sent, ["next"]);
  }),
);
