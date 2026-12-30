import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { keccak256, parseTransaction, recoverTransactionAddress } from "viem";
import { type Hex, RpcError, Signer, Transport, Tx } from "../../../src/index.ts";
import { chain } from "../../harness/chains.ts";
import { reasonOf } from "../../harness/reasonOf.ts";
import { Alice, alice, bob } from "./kit.ts";

/** Every field set: the signer asks for the count of the account, and sends. */
const fields = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };

/** A node that says `chains`, one each time it is asked and the last from then on. None: no method. */
const node = (...chains: ReadonlyArray<number>) => {
  const left = [...chains];
  const sent: Array<Hex.Hex> = [];
  let count = 0;
  const layer = Layer.succeed(Transport.Transport)({
    request: (method, params) =>
      Effect.suspend((): Effect.Effect<unknown, RpcError.RpcError> => {
        if (method === "eth_chainId" && left.length > 0) {
          const says = left.length > 1 ? left.shift()! : left[0]!;
          return Effect.succeed(`0x${says.toString(16)}`);
        }
        if (method === "eth_getTransactionCount") return Effect.succeed(`0x${count.toString(16)}`);
        if (method !== "eth_sendRawTransaction") {
          return Effect.fail(RpcError.fromWire({ code: -32601, message: `no method ${method}` }));
        }
        const [raw] = params as readonly [Hex.Hex];
        sent.push(raw);
        count++;
        return Effect.succeed(keccak256(raw));
      }),
  });
  return { sent, layer };
};

const pay = Tx.submit({ to: bob.address, value: 1n }, { fields });

const authorize = Signer.signAuthorization(bob.address, { nonce: 7, deployedLater: true });

describe("The chain a key signs for", () => {
  for (const [what, says] of [
    ["says it", [1]],
    ["does not say one", []],
    ["says it, and another one later", [1, 8453]],
  ] as const) {
    it.effect(`is the one the program named, over a node that ${what}`, () =>
      Effect.gen(function* () {
        const { layer, sent } = node(...says);
        const [, , authorization] = yield* Effect.all([pay, pay, authorize]).pipe(
          Effect.provide(Transport.bare(chain(1).pipe(Transport.fromLayer(layer)))),
          Effect.provide(Alice),
        );
        assert.strictEqual(authorization.chainId, 1n);
        assert.deepStrictEqual(
          sent.map((raw) => parseTransaction(raw).chainId),
          [1, 1],
        );
        for (const raw of sent) {
          const signer = yield* Effect.promise(() =>
            recoverTransactionAddress({ serializedTransaction: raw as `0x02${string}` }),
          );
          assert.strictEqual(signer.toLowerCase(), alice.address);
        }
      }),
    );
  }

  it.effect("is no other: over a node of another chain nothing is signed", () =>
    Effect.gen(function* () {
      const { layer, sent } = node(8453);
      let signed = 0;
      const Counting = Signer.fromSign({
        address: alice.address,
        sign: () => Effect.sync(() => (signed++, `0x${"11".repeat(65)}` as Hex.Hex)),
      });
      const error = yield* Effect.flip(pay).pipe(
        Effect.provide(Transport.bare(chain(1).pipe(Transport.fromLayer(layer)))),
        Effect.provide(Counting),
      );
      assert.deepStrictEqual(reasonOf(error), { _tag: "WrongChain", expected: 1, actual: 8453 });
      assert.deepStrictEqual([signed, sent.length], [0, 0]);
    }),
  );

  it.effect("is the one its node says when the program named none", () =>
    Effect.gen(function* () {
      const { layer, sent } = node(8453);
      const [, authorization] = yield* Effect.all([pay, authorize]).pipe(
        Effect.provide(layer),
        Effect.provide(Alice),
      );
      assert.strictEqual(authorization.chainId, 8453n);
      assert.deepStrictEqual(
        sent.map((raw) => parseTransaction(raw).chainId),
        [8453],
      );
    }),
  );
});
