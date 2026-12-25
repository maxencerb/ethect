import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, RpcError, Signer, Transport, Tx } from "../../src/index.ts";
import { TestSigner } from "../../src/testing.ts";
import { lies } from "../signer/lies.ts";

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;

it.effect("has the key of each account, which no log shows", () =>
  Effect.gen(function* () {
    const addresses = yield* Effect.forEach(TestSigner.keys, (key) =>
      Signer.address.pipe(Effect.provide(Signer.privateKey(key))),
    );
    assert.deepStrictEqual(addresses, [...TestSigner.accounts]);
    assert.notInclude(JSON.stringify(TestSigner.keys), "ac0974");
  }),
);

/** A node that has the key of `alice`, and answers a transaction with an error. */
const node = (error: { readonly code: number; readonly message: string }, placed = true) =>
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
          case "eth_getCode":
            return Effect.succeed("0x");
          case "anvil_setCode":
            if (placed) return Effect.succeed(null);
          // falls through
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
      assert.strictEqual(error.reason._tag, "Unanswered");
    }),
  );

  /** Two calls as one, on a node that takes the code of the account, or fails there already. */
  const asOne = (error: { readonly code: number; readonly message: string }, placed?: boolean) =>
    Effect.flip(
      Tx.submit([
        { to: bob, value: 1n },
        { to: bob, value: 2n },
      ]),
    ).pipe(
      Effect.provide(TestSigner.layer({ accounts: [alice], atomic: "supported" })),
      node(error, placed),
    );

  it.effect("refuses fields for each of several calls as one, as a signer with a key does", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Tx.submit(
          [
            { to: bob, value: 1n },
            { to: bob, value: 2n },
          ],
          { fields: [{ nonce: 5 }, { nonce: 9, maxFeePerGas: 1n }] },
        ),
      );
      assert.deepInclude(error, { _tag: "TxUnsupported", reason: { _tag: "Atomic" } });
      assert.include(error.message, "fields of its own");
    }).pipe(
      Effect.provide(TestSigner.layer({ accounts: [alice], atomic: "supported" })),
      node({ code: -32000, message: "it was sent" }),
    ),
  );

  it.effect("several calls as one: the same", () =>
    Effect.gen(function* () {
      for (const lie of [...lies, { code: -32603, message: "Internal error" }]) {
        const error = yield* asOne(lie);
        assert(error._tag === "TxLost", lie.message);
        assert.strictEqual(error.reason._tag, "Unanswered");
      }
      const refusal = yield* asOne({ code: -32000, message: "insufficient funds" });
      assert.strictEqual(refusal._tag, "SignerError");
    }),
  );

  it.effect("of several, one that nobody answered for: the receipts of those before it", () =>
    Effect.gen(function* () {
      const hash = `0x${"c1".repeat(32)}`;
      let sent = 0;
      const answering = Transport.Transport.of({
        request: (method) => {
          if (method === "eth_chainId") return Effect.succeed("0x7a69");
          if (method === "eth_estimateGas") return Effect.succeed("0x5208");
          if (method === "eth_sendTransaction" && sent++ === 0) return Effect.succeed(hash);
          if (method === "eth_getTransactionReceipt") {
            return Effect.succeed({
              transactionHash: hash,
              transactionIndex: "0x0",
              blockHash: `0x${"bb".repeat(32)}`,
              blockNumber: "0x5",
              from: alice,
              to: bob,
              cumulativeGasUsed: "0x5208",
              gasUsed: "0x5208",
              logs: [],
              logsBloom: "0x",
              status: "0x1",
            });
          }
          return Effect.fail(RpcError.fromWire({ code: -32002, message: "request timed out" }));
        },
      });
      const error = yield* Effect.flip(
        Tx.send([1n, 2n, 3n].map((value) => ({ to: bob, value }))),
      ).pipe(
        Effect.provide(TestSigner.layer({ accounts: [alice], unattended: true })),
        Effect.provideService(Transport.Transport, answering),
      );
      assert(error._tag === "TxLost");
      assert.isUndefined(error.pending);
      assert.deepStrictEqual(
        error.receipts.map(({ transactionHash }) => transactionHash),
        [hash],
      );
      assert.strictEqual(sent, 2);
    }),
  );

  it.effect("and an error before they are sent says that nothing was", () =>
    Effect.gen(function* () {
      const error = yield* asOne({ code: -32603, message: "Internal error" }, false);
      assert.strictEqual(error._tag, "RpcError");
    }),
  );
});
