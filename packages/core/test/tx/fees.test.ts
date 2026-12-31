import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { parseTransaction } from "viem";
import { Signer, Transport, Tx } from "../../src/index.ts";
import { TestSigner } from "../../src/testing.ts";
import * as Ledger from "../signer/local/ledger.ts";
import { Alice, alice, bob, pay } from "../signer/local/kit.ts";

// A rule for the fees of a whole program. Everything here is read in what the node was sent.

const gwei = 10n ** 9n;
const payment = pay(bob.address, 7n);
const gas = 21_000n;

/** A node whose base fee is 10 gwei, and which suggests a tip of 1. */
const market = () => {
  const node = Ledger.make();
  node.state.base = 10n * gwei;
  const asked: Array<string> = [];
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.updateService(Transport.Transport, (transport) => ({
        ...transport,
        request: (method, params) => {
          asked.push(method);
          return method === "eth_maxPriorityFeePerGas"
            ? Effect.succeed("0x3b9aca00")
            : transport.request(method, params);
        },
      })),
      node.provide,
    );
  return { ...node, asked, provide };
};

const keeper: Tx.Fees = ({ base, tip }) => ({
  maxFeePerGas: (base * 12n) / 10n + 3n * tip,
  maxPriorityFeePerGas: 3n * tip,
});
const ruled = Effect.provideService(Tx.Fees, keeper);

/** What the node was sent, as the most and the tip in gwei. */
const paid = (node: ReturnType<typeof market>) =>
  node.taken.map(({ cap, tip }) => [Number(cap) / 1e9, Number(tip) / 1e9]);

describe("Tx.Fees", { concurrent: true }, () => {
  it.effect.each([
    ["a send", {}, {}, [15, 3]],
    ["a tip that was set", { maxPriorityFeePerGas: 2n * gwei }, {}, [18, 2]],
    ["a cap that was set", { maxFeePerGas: 40n * gwei }, {}, [40, 3]],
    ["a cap below its tip", { maxFeePerGas: 2n * gwei }, {}, [2, 2]],
    ["a limit below its cap", {}, { maxGasPrice: 14n * gwei }, [14, 3]],
  ] as const)("%s: the fees are those", ([, fields, options, fees]) => {
    const node = market();
    return Effect.gen(function* () {
      yield* ruled(Tx.submit(payment, { fields, ...options }));
      assert.deepStrictEqual(paid(node), [[...fees]]);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("holds for every send of a program, and for none outside of it", () => {
    const node = market();
    return Effect.gen(function* () {
      yield* ruled(
        Effect.andThen(Tx.submit([payment, payment], { fields: { gas } }), Tx.submit(payment)),
      );
      yield* Tx.submit(payment);
      assert.deepStrictEqual(paid(node), [
        [15, 3],
        [15, 3],
        [15, 3],
        [21, 1],
      ]);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect(
    "an estimate, and a transaction that is signed and not sent, have the same fees",
    () => {
      const node = market();
      return Effect.gen(function* () {
        const { fields } = yield* ruled(Tx.estimate(payment));
        const signed = yield* ruled(Signer.signTransaction(payment));
        const { maxFeePerGas, maxPriorityFeePerGas } = parseTransaction(signed.raw);
        const fees = { maxFeePerGas: 15n * gwei, maxPriorityFeePerGas: 3n * gwei };
        assert.deepInclude(fields[0], fees);
        assert.deepStrictEqual({ maxFeePerGas, maxPriorityFeePerGas }, fees);
      }).pipe(Effect.provide(Alice), node.provide);
    },
  );

  it.effect.each([
    ["speedUp", Tx.speedUp],
    ["cancel", Tx.cancel],
  ] as const)("Tx.%s pays what it gives, or an eighth more when that is more", ([, replace]) => {
    const node = market();
    return Effect.gen(function* () {
      const sent = yield* Tx.submit(payment);
      const high = Effect.provideService(Tx.Fees, () => ({
        maxFeePerGas: 90n * gwei,
        maxPriorityFeePerGas: 9n * gwei,
      }));
      const second = yield* high(replace(sent));
      yield* ruled(replace(second));
      const [, now, last] = paid(node);
      assert.deepStrictEqual(now, [90, 9]);
      assert.deepStrictEqual(last, [101.250000001, 10.125000001]);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("is not asked where one price is all that is paid", () => {
    const node = market();
    const never = Effect.provideService(Tx.Fees, () => assert.fail("It was asked"));
    return Effect.gen(function* () {
      const both = { maxFeePerGas: 30n * gwei, maxPriorityFeePerGas: gwei };
      yield* never(Tx.submit(payment, { fields: both }));
      assert.deepStrictEqual(paid(node), [[30, 1]]);
      const fields = { gasPrice: 30n * gwei };
      const signed = yield* never(Signer.signTransaction(payment, { fields }));
      assert.strictEqual(parseTransaction(signed.raw).gasPrice, 30n * gwei);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("takes no request more", () => {
    const [one, two] = [market(), market()];
    const send = Tx.submit(payment).pipe(Effect.provide(Alice, { local: true }));
    return Effect.gen(function* () {
      yield* one.provide(send);
      yield* two.provide(ruled(send));
      assert.sameMembers(two.asked, one.asked);
    });
  });

  it.effect("a test signer pays what it gives, and lets the node pick with no rule", () => {
    const node = market();
    const sent: Array<unknown> = [];
    const unlocked = Effect.updateService(Transport.Transport, (transport) =>
      Transport.Transport.of({
        ...transport,
        request: (method, params) => {
          if (method !== "eth_sendTransaction") return transport.request(method, params);
          sent.push(...(params as ReadonlyArray<unknown>));
          return Effect.succeed(`0x${"11".repeat(32)}`);
        },
      }),
    );
    return Effect.gen(function* () {
      yield* ruled(Tx.submit(payment));
      yield* Tx.submit(payment);
      const fees = { maxFeePerGas: "0x37e11d600", maxPriorityFeePerGas: "0xb2d05e00" };
      assert.deepInclude(sent[0], fees);
      assert.notProperty(sent[1], "maxFeePerGas");
    }).pipe(
      Effect.provide(TestSigner.layer({ accounts: [alice.address] })),
      unlocked,
      node.provide,
    );
  });

  it.effect.each([
    ["less than the base fee", 9n, 1n, "FeeTooLow", "9 gwei, and the base fee is 10 gwei"],
    ["a tip above the most", 20n, 21n, "Unknown", "20 gwei, and the tip is 21 gwei"],
    ["a tip below nothing", 20n, -1n, "Unknown", "20 gwei, and the tip is"],
  ] as const)("%s: nothing is signed, and it says why", ([, cap, tip, reason, words]) => {
    const node = market();
    const wrong = Effect.provideService(Tx.Fees, () => ({
      maxFeePerGas: cap * gwei,
      maxPriorityFeePerGas: tip * gwei,
    }));
    return Effect.gen(function* () {
      const sent = yield* Tx.submit(payment);
      const fields = { maxFeePerGas: 50n * gwei };
      const sends = [Tx.submit(payment), Tx.submit(payment, { fields })];
      const others = [Effect.asVoid(Tx.estimate(payment)), Effect.asVoid(Tx.speedUp(sent))];
      for (const send of [...sends.map(Effect.asVoid), ...others]) {
        const error = yield* Effect.flip(wrong(send));
        assert(error._tag === "SignerError");
        assert.strictEqual(error.reason._tag, reason);
        assert.include(error.message, words);
      }
      for (const send of sends) assert.isTrue(Tx.isUnsent(yield* Effect.flip(wrong(send))));
      assert.lengthOf(node.taken, 1);
      // the nonce of what was refused is that of the next one
      const next = yield* Effect.forkChild(Tx.submit(payment));
      yield* TestClock.adjust("1 second");
      yield* Fiber.join(next);
      assert.lengthOf(node.taken, 2);
    }).pipe(Effect.provide(Alice), node.provide);
  });
});
