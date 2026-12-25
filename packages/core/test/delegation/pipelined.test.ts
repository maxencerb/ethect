/**
 * Several transactions of one account on their way at once, one of which delegates: it takes two
 * nonces, its own and that of its authorization. The node here is written by the test: anvil
 * keeps what comes after an authorization of the account waiting for ever.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Logger } from "effect";
import { keccak256 } from "viem";
import { Blob, type Hex, RpcError, Signer, Transaction, Transport, Tx } from "../../src/index.ts";
import { ok } from "../crypto/keys.ts";
import { first, sidecarOf } from "../fixtures/blobs.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { alice, ANVIL, bob, keyOf } from "../signer/local/kit.ts";

const Fast = Signer.privateKey(keyOf(alice), {
  nonces: Signer.Nonces.pipelined({ inFlight: 8, gap: "fill" }),
});

/** What the node answers. The sends set their gas and their fees: only a filler asks for them. */
const answers: Readonly<Record<string, unknown>> = {
  eth_chainId: "0x7a69",
  eth_getTransactionCount: "0x0",
  eth_gasPrice: "0x3b9aca00",
  eth_maxPriorityFeePerGas: "0x1",
  eth_getBlockByNumber: null,
  eth_estimateGas: "0x5208",
};

/**
 * A node that takes every transaction. Told to, it refuses one that delegates, once three others
 * went out: they took the nonces above, and wait behind it.
 */
const node = ({ refuses }: { readonly refuses: boolean }) => {
  const taken: Array<Transaction.Unsigned> = [];
  const send = Effect.fnUntraced(function* (raw: Hex.Hex) {
    const { transaction } = ok(Transaction.parseResult(raw));
    if (refuses && transaction.authorizationList !== undefined) {
      yield* Effect.repeat(Effect.yieldNow, { until: () => taken.length === 3 });
      return yield* RpcError.fromWire({ code: -32000, message: "transaction underpriced" });
    }
    taken.push(transaction);
    return keccak256(raw);
  });
  const transport = Transport.Transport.of({
    request: (method, params) =>
      method === "eth_sendRawTransaction"
        ? send((params as ReadonlyArray<Hex.Hex>)[0]!)
        : method in answers
          ? Effect.succeed(answers[method])
          : Effect.fail(RpcError.fromWire({ code: -32601, message: `no method ${method}` })),
  });
  return { taken, provide: Effect.provideService(Transport.Transport, transport) };
};

const fields = { gas: 100_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };
const pay = (value: bigint) => Tx.submit({ to: bob.address, value }, { fields });
const nonces = (sent: Tx.Pending) => (sent._tag === "Transactions" ? sent.nonces : undefined);

describe("pipelined nonces, with a transaction that delegates", () => {
  const sends = [pay(1n), pay(2n).pipe(Tx.delegate(simple7702.address)), pay(3n), pay(4n)];

  it.effect("no other transaction takes the nonce of its authorization", () =>
    Effect.gen(function* () {
      const { taken, provide } = node({ refuses: false });
      const pending = yield* Effect.all(sends, { concurrency: "unbounded" }).pipe(provide);
      assert.deepStrictEqual(pending.map(nonces), [[0], [1], [3], [4]]);
      const delegating = taken.find(({ authorizationList }) => authorizationList !== undefined);
      assert.deepStrictEqual(
        [delegating?.nonce, delegating?.authorizationList?.[0]?.nonce],
        [1, 2n],
      );
    }).pipe(Effect.provide(Fast)),
  );

  it.effect("refused, both of its nonces are filled for those that wait behind", () =>
    Effect.gen(function* () {
      const { taken, provide } = node({ refuses: true });
      const outcomes = yield* Effect.all(sends.map(Effect.result), {
        concurrency: "unbounded",
      }).pipe(provide, Effect.provide(Logger.layer([])));
      assert.deepStrictEqual(
        outcomes.map(({ _tag }) => _tag),
        ["Success", "Failure", "Success", "Success"],
      );
      const filled = taken.filter(({ to, value }) => to === alice.address && value === 0n);
      assert.deepStrictEqual(
        filled.map(({ nonce, chainId, authorizationList }) => [nonce, chainId, authorizationList]),
        [
          [1, ANVIL, undefined],
          [2, ANVIL, undefined],
        ],
      );
      assert.deepStrictEqual(new Set(taken.map(({ nonce }) => nonce)), new Set([0, 1, 2, 3, 4]));
    }).pipe(Effect.provide(Fast)),
  );

  const blobs = Effect.flatMap(sidecarOf(first), (sidecar) =>
    Tx.submit(
      { to: bob.address, value: 2n },
      { fields: { ...fields, maxFeePerBlobGas: 1n, sidecar } },
    ),
  );

  it.live.each([
    // Geth and others take nothing above a gap of an account that delegates, and no blobs
    ["an account that delegates", "gapped-nonce tx from delegated accounts", pay(2n)],
    ["blobs", "nonce too high: tx nonce 1, gapped nonce 0", blobs],
  ] as const)(
    "a nonce given back is filled at once for what waits behind it: %s",
    ([, message, held]) =>
      Effect.gen(function* () {
        const taken: Array<Transaction.Unsigned> = [];
        let holds = 0;
        const send = Effect.fnUntraced(function* (raw: Hex.Hex) {
          // the hash is that of the transaction without its blobs
          const alone = raw.startsWith("0x03") ? ok(Blob.detachResult(raw)).raw : raw;
          const { transaction } = ok(Transaction.parseResult(alone));
          if (transaction.nonce !== taken.length) {
            holds += 1;
            return yield* RpcError.fromWire({ code: -32000, message });
          }
          if (transaction.value === 1n) {
            yield* Effect.repeat(Effect.sleep("1 millis"), { until: () => holds > 0 });
            return yield* RpcError.fromWire({ code: -32000, message: "transaction underpriced" });
          }
          taken.push(transaction);
          return keccak256(alone);
        });
        const provide = Effect.provideService(
          Transport.Transport,
          Transport.Transport.of({
            request: (method, params) =>
              method === "eth_sendRawTransaction"
                ? send((params as ReadonlyArray<Hex.Hex>)[0]!)
                : Effect.succeed(answers[method]),
          }),
        );
        const outcomes = yield* Effect.all([Effect.result(pay(1n)), Effect.result(held)], {
          concurrency: "unbounded",
        }).pipe(provide, Effect.provide(Logger.layer([])));
        assert.deepStrictEqual(
          outcomes.map(({ _tag }) => _tag),
          ["Failure", "Success"],
        );
        assert.deepStrictEqual(
          taken.map(({ nonce, value }) => [nonce, value]),
          [
            [0, 0n],
            [1, 2n],
          ],
        );
      }).pipe(Effect.provide(Fast)),
  );
});
