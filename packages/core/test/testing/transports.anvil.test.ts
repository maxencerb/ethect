import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Stream } from "effect";
import { base } from "../../src/chains.ts";
import { Block, Call, Erc20 } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode, TestSigner } from "../../src/testing.ts";
import * as Leased from "../harness/leased.ts";

const [alice, bob] = TestSigner.accounts;
const asBase = { args: ["--chain-id", `${base.id}`] };

/** The code of a contract that answers one word, `value`, to every call. */
const answering = (value: number) =>
  `0x60${value.toString(16).padStart(2, "0")}60005260206000f3` as const;
const token = Erc20(bob);
/** What a program reads, with the memory that its transport brings. */
const decimals = (value: number) =>
  Effect.gen(function* () {
    yield* Anvil.setCode(bob, answering(value));
    return yield* token.decimals();
  });

describe("the transports of an AnvilNode", () => {
  for (const [name, transport] of [
    ["http", AnvilNode.http],
    ["webSocket", AnvilNode.webSocket],
  ] as const) {
    describe(name, () => {
      it.live("reaches the node in context, on the chain of anvil", () =>
        Effect.gen(function* () {
          const hash = yield* Eth.sendTransactionSync({ from: alice, to: bob, value: 1n });
          assert.strictEqual(hash.blockNumber, 1n);
          assert.strictEqual(yield* Call.blockNumber, 1n);
        }).pipe(Effect.provide(transport().pipe(Layer.provideMerge(Leased.layer())))),
      );

      it.live("is on the chain it is told, when the node is on it too", () =>
        Effect.gen(function* () {
          assert.strictEqual(yield* Eth.chainId(), base.id);
          assert.strictEqual(yield* Eth.blockNumber(), 0n);
        }).pipe(Effect.provide(transport(base).pipe(Layer.provideMerge(Leased.layer(asBase))))),
      );

      it.live("refuses a node that is on another chain", () =>
        Effect.gen(function* () {
          const refused = yield* Eth.blockNumber().pipe(
            Effect.as("answered"),
            Effect.catchReason("TransportError", "WrongChain", () => Effect.succeed("refused")),
          );
          assert.strictEqual(refused, "refused");
        }).pipe(Effect.provide(transport(base).pipe(Layer.provideMerge(Leased.layer())))),
      );

      it.live("keeps nothing for the next test, whichever chain it is on", () =>
        Effect.gen(function* () {
          const read = (value: number) =>
            decimals(value).pipe(
              Effect.provide(transport(base).pipe(Layer.provideMerge(Leased.layer(asBase)))),
            );
          assert.strictEqual(yield* read(6), 6);
          assert.strictEqual(yield* read(18), 18);
        }),
      );
    });
  }

  it.live("webSocket pushes the blocks", () =>
    Effect.gen(function* () {
      yield* Anvil.mine(1).pipe(
        Effect.delay("20 millis"),
        Effect.repeat({ times: 20 }),
        Effect.forkScoped,
      );
      const seen = yield* Block.watch.pipe(Stream.take(2), Stream.runCollect);
      assert.strictEqual(seen.length, 2);
    }).pipe(Effect.provide(AnvilNode.webSocket().pipe(Layer.provideMerge(Leased.layer())))),
  );
});
