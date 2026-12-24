import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { type Address, type Hash, RpcError, Transport, Tx } from "../../src/index.ts";
import { scripted } from "./kit.ts";

// What `Tx.submit` keeps of a transaction whose signer said the hash alone, as a wallet does.

const bob = `0x${"b0".repeat(20)}` as Address.Address;
const relayer = `0x${"4e".repeat(20)}` as Address.Address;
const A = `0x${"aa".repeat(32)}` as Hash.Hash;

/** A transaction as the node has it: not what was asked, since the user changed the value. */
const transaction = (from: string, more: object = {}) => ({
  hash: A,
  from,
  to: bob,
  nonce: "0x7",
  gas: "0x5208",
  gasPrice: "0x1",
  value: "0x2",
  input: "0x",
  blockHash: null,
  blockNumber: null,
  transactionIndex: null,
  r: "0x1",
  s: "0x1",
  ...more,
});

/** Submits a call through a signer that answers `more` with the hash, over a node that answers `known`. */
const submitting = (known: Effect.Effect<unknown, Transport.Error>, more: object = {}) => {
  const asked: Array<string> = [];
  const answered: Tx.Transactions = {
    _tag: "Transactions",
    hashes: [A],
    ...more,
    from: `0x${"a1".repeat(20)}` as Address.Address,
    chainId: 1,
  };
  const signer = scripted({ submit: () => Effect.succeed(answered) });
  const node = Transport.Transport.of({
    request: (method) =>
      Effect.suspend(() => {
        asked.push(method);
        return method === "eth_chainId" ? Effect.succeed("0x1") : known;
      }),
  });
  const submitted = Tx.submit({ to: bob, value: 1n }).pipe(
    signer.provide,
    Effect.provideService(Transport.Transport, node),
  );
  return { asked, answered, submitted, account: signer.account };
};

describe("Tx.submit: what is kept of a transaction whose signer says its hash alone", () => {
  it.effect("its nonce and what it carries, as the node has them", () =>
    Effect.gen(function* () {
      const { account } = submitting(Effect.succeed(null));
      const { asked, answered, submitted } = submitting(Effect.succeed(transaction(account)));
      assert.deepStrictEqual(yield* submitted, {
        ...answered,
        nonces: [7],
        calls: [{ to: bob, data: "0x", value: 2n }],
      });
      assert.deepStrictEqual(asked, ["eth_chainId", "eth_getTransactionByHash"]);
    }),
  );

  it.effect.each([
    ["the node does not have it yet", Effect.succeed(null)],
    ["the node refuses", Effect.fail(RpcError.fromWire({ code: -32005, message: "Slow down" }))],
    [
      "another account sent it: its nonce is not one of this one",
      Effect.succeed(transaction(relayer)),
    ],
    [
      "it is of a type that does not say what it carries",
      Effect.succeed(transaction(`0x${"a1".repeat(20)}`, { type: "0x76", to: undefined })),
    ],
  ] as const)("nothing when %s, and it is submitted all the same", ([, known]) =>
    Effect.gen(function* () {
      const { asked, answered, submitted } = submitting(known);
      assert.deepStrictEqual(yield* submitted, answered);
      // asked once: nobody waits for a node to hear of it
      assert.deepStrictEqual(asked, ["eth_chainId", "eth_getTransactionByHash"]);
    }),
  );

  it.effect("a node that does not answer is given two seconds", () =>
    Effect.gen(function* () {
      const { asked, answered, submitted } = submitting(Effect.never);
      const running = yield* Effect.forkChild(submitted);
      yield* Effect.repeat(Effect.yieldNow, { until: () => asked.length === 2 });
      yield* TestClock.adjust("1999 millis");
      assert.isUndefined(running.pollUnsafe());
      yield* TestClock.adjust("1 millis");
      assert.deepStrictEqual(yield* Fiber.join(running), answered);
    }),
  );

  it.effect("a signer that says the nonce knows what it sent: the node is not asked", () =>
    Effect.gen(function* () {
      const { asked, answered, submitted } = submitting(Effect.succeed(null), { nonces: [7] });
      assert.strictEqual(yield* submitted, answered);
      assert.deepStrictEqual(asked, ["eth_chainId"]);
    }),
  );
});
