import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, RpcError, Transport, Tx } from "../../src/index.ts";
import { TestSigner } from "../../src/testing.ts";

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;

/** A node that has the key of `alice`, and answers a transaction with an error. */
const node = (error: { readonly code: number; readonly message: string }) =>
  Effect.provideService(
    Transport.Transport,
    Transport.Transport.of({
      request: (method) => {
        switch (method) {
          case "eth_chainId":
            return Effect.succeed("0x7a69");
          case "eth_accounts":
            return Effect.succeed([alice]);
          case "eth_estimateGas":
            return Effect.succeed("0x5208");
          default:
            return Effect.fail(RpcError.fromWire(error));
        }
      },
    }),
  );

const refused = (error: { readonly code: number; readonly message: string }) =>
  Effect.flip(Tx.submit({ to: bob, value: 1n })).pipe(
    Effect.provide(TestSigner.layer({ accounts: [alice] })),
    node(error),
  );

describe("TestSigner: a node that does not take a transaction", () => {
  it.effect("a refusal is one: nothing was sent", () =>
    Effect.gen(function* () {
      const error = yield* refused({ code: -32000, message: "insufficient funds" });
      assert.strictEqual(error._tag, "SignerError");
    }),
  );

  it.effect("an error that is no refusal is no answer: it may have been sent", () =>
    Effect.gen(function* () {
      const error = yield* refused({ code: -32002, message: "request timed out" });
      assert(error._tag === "TxLost");
      assert.strictEqual(error.reason, "unanswered");
    }),
  );
});
