/** What a request costs, and what of it the signer is held to. The nodes answer what a test writes. */
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect } from "effect";
import type * as Tx from "@ethect/core/Tx";
import { Wallet } from "../../src/wallet.ts";
import { alice, bob } from "../harness/phone.ts";
import { block, scripted } from "../harness/signing.ts";

const call = { to: bob, data: "0x", value: 5n } as const;

/** A request that asks something, with nothing else in it that an estimate looks at. */
const asking = (ask: Wallet.Ask): Wallet.Request => ({
  session: {} as Wallet.Session,
  chainId: 1,
  method: "",
  params: [],
  ask,
  expiresAt: DateTime.makeUnsafe(0),
  answerWith: () => Effect.succeed(false),
  reject: Effect.void,
  over: Effect.never,
});
const paying = (fields: Tx.Fields, sends = true) =>
  asking({ _tag: "Transaction", from: alice, call, fields, sends });

/** Estimates over a node with a base fee, or without one, and keeps what that node was asked. */
const estimated = (request: Wallet.Request, hasBase = true) =>
  Effect.gen(function* () {
    const asked: Array<{ readonly method: string; readonly params: string }> = [];
    const { layer } = scripted({
      node: (method, params) => {
        asked.push({ method, params: JSON.stringify(params) });
        switch (method) {
          case "eth_getBlockByNumber":
            return hasBase ? { ...block, baseFeePerGas: "0x64" } : block;
          case "eth_maxPriorityFeePerGas":
            return "0x2";
          case "eth_gasPrice":
            return "0x7";
          default:
            return "0x5208";
        }
      },
    });
    const cost = yield* Effect.exit(Effect.provide(Wallet.estimate(request), layer));
    return { cost, asked };
  });

/** What the signer is given to fill, and the most that was shown. */
const heldBy = Effect.fnUntraced(function* (request: Wallet.Request, hasBase = true) {
  const { cost } = yield* estimated(request, hasBase);
  const { maxFee, request: held } = yield* cost;
  return { maxFee, fields: held.ask._tag === "Transaction" ? held.ask.fields : undefined };
});

describe("the estimate of a request", () => {
  it.effect("holds the signer to the gas and the highest fee, and leaves it the tip", () =>
    Effect.gen(function* () {
      const { fields, maxFee } = yield* heldBy(paying({}));
      assert.hasAllKeys(fields, ["gas", "maxFeePerGas"]);
      assert.strictEqual(fields!.gas! * fields!.maxFeePerGas!, maxFee);
      assert.isAbove(Number(fields!.maxFeePerGas), 0x64);
    }),
  );

  it.effect("with no base fee holds it to the gas alone: the price is asked with the nonce", () =>
    Effect.gen(function* () {
      const { fields, maxFee } = yield* heldBy(paying({ gas: 50_000n }), false);
      assert.deepStrictEqual(fields, { gas: 50_000n });
      assert.strictEqual(maxFee % 50_000n, 0n);
    }),
  );

  it.effect("keeps all that the app set, of a transaction the app sends itself", () =>
    Effect.gen(function* () {
      const set = {
        gas: 50_000n,
        nonce: 9,
        maxFeePerGas: 1_000n,
        maxPriorityFeePerGas: 3n,
        accessList: [],
      };
      const { fields, maxFee } = yield* heldBy(paying(set, false));
      assert.deepStrictEqual(fields, set);
      assert.strictEqual(maxFee, 50_000_000n);
    }),
  );

  it.effect("holds the price of a legacy transaction the app sends itself", () =>
    Effect.gen(function* () {
      for (const type of ["legacy", "eip2930"] as const) {
        const { fields, maxFee } = yield* heldBy(paying({ type, gas: 50_000n }, false));
        assert.deepStrictEqual(fields, { type, gas: 50_000n, gasPrice: 7n });
        assert.strictEqual(maxFee, 350_000n);
      }
    }),
  );

  it.effect("with no base fee keeps the price when the wallet only signs", () =>
    Effect.gen(function* () {
      const { fields, maxFee } = yield* heldBy(paying({ gas: 50_000n }, false), false);
      assert.deepStrictEqual(fields, { gas: 50_000n, gasPrice: 7n });
      assert.strictEqual(maxFee, 350_000n);
    }),
  );

  it.effect("runs several calls from the account that would send them", () =>
    Effect.gen(function* () {
      const several = { atomicRequired: false, capabilities: {}, calls: [call, call] };
      const { asked } = yield* estimated(asking({ _tag: "Calls", from: bob, ...several }));
      const [simulated] = asked.filter(({ method }) => method === "eth_simulateV1");
      assert.include(simulated?.params.toLowerCase(), `"from":"${bob.toLowerCase()}"`);
    }),
  );
});
