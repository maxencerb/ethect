import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Option, Result } from "effect";
import { TestClock } from "effect/testing";
import { parseTransaction } from "viem";
import * as Mark from "../../src/internal/mark.ts";
import { Blob, type Hex, Signer, Transaction, Transport, Tx } from "../../src/index.ts";
import { TestSigner } from "../../src/testing.ts";
import { first as blob, second, sidecarOf } from "../fixtures/blobs.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { refusal } from "../harness/mockPool.ts";
import * as Ledger from "../signer/local/ledger.ts";
import { Alice, alice, bob, keyOf, pay } from "../signer/local/kit.ts";
import { scripted } from "./kit.ts";
import { gwei, market, unlocked } from "./market.ts";
import { table } from "./table.ts";

// The most that a whole send takes in fees. What is signed is read, and added up here by itself.

const payment = pay(bob.address, 7n);
/** The gas of a payment, and what it pays at the most when nothing holds it: 21 gwei a unit. */
const GAS = 21_000n;
const FREE = GAS * 21n * gwei;

/** The most that a signed transaction can take. */
const mostOf = (raw: Hex.Hex) => {
  const { gas = 0n, gasPrice, maxFeePerGas, ...rest } = parseTransaction(raw as `0x02${string}`);
  const { maxFeePerBlobGas = 0n, blobVersionedHashes = [] } = rest as unknown as {
    maxFeePerBlobGas?: bigint;
    blobVersionedHashes?: ReadonlyArray<string>;
  };
  const price = (gasPrice as bigint | undefined) ?? maxFeePerGas ?? 0n;
  return gas * price + maxFeePerBlobGas * 131_072n * BigInt(blobVersionedHashes.length);
};
const total = (raws: ReadonlyArray<Hex.Hex>) => raws.reduce((sum, raw) => sum + mostOf(raw), 0n);

/** Keeps the bytes of all that is signed. */
const signing = () => {
  const raws: Array<Hex.Hex> = [];
  const onSigned = ({ raw }: Signer.Signed) => Effect.sync(() => raws.push(raw));
  return { raws, onSigned };
};

const tooHigh = (error: unknown, fee: bigint, maxFee: bigint) => {
  assert.instanceOf(error, Signer.Error);
  assert.deepStrictEqual(error.reason, { _tag: "FeeTooHigh", fee, maxFee });
  assert.include(error.message, `${Number(fee) / 1e18} ether`);
  assert.include(error.message, `${Number(maxFee) / 1e18} ether`);
};

/** Mines what is sent, for a send that waits. */
const mining = <A, E, R>(node: ReturnType<typeof market>, sending: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Effect.result(sending));
    for (let round = 0; round < 8; round++) {
      yield* TestClock.adjust("2 seconds");
      node.mine();
    }
    yield* TestClock.adjust("4 seconds");
    return yield* Fiber.join(fiber);
  });

/** The same node, whose receipts say no price, as one from before London. */
const priceless =
  (node: ReturnType<typeof market>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.updateService(Transport.Transport, (transport) => ({
        ...transport,
        request: (method, params) =>
          Effect.map(transport.request(method, params), (answer) =>
            method === "eth_getTransactionReceipt" && answer !== null
              ? { ...(answer as object), effectiveGasPrice: undefined }
              : answer,
          ),
      })),
      node.provide,
    );

/** A node that is behind: it has no receipt of what it counts. */
const receiptless = Effect.updateService(Transport.Transport, (transport) => ({
  ...transport,
  request: (method, params) =>
    method === "eth_getTransactionReceipt"
      ? Effect.succeed(null)
      : transport.request(method, params),
}));

describe("one call from a key, under a `maxFee`", { concurrent: true }, () => {
  it.effect.each([
    ["none", undefined, {}, [21n * gwei, gwei]],
    ["what is picked fits", FREE, {}, [21n * gwei, gwei]],
    ["one wei less: the cap is what fits", FREE - 1n, {}, [21n * gwei - 1n, gwei]],
    ["the cap is lowered to what fits", GAS * 15n * gwei, {}, [15n * gwei, gwei]],
    ["down to the base fee", GAS * 10n * gwei, {}, [10n * gwei, gwei]],
    ["it is rounded down", GAS * 15n * gwei + GAS - 1n, {}, [15n * gwei, gwei]],
    ["over a gas limit of your own", GAS * 30n * gwei, { gas: 2n * GAS }, [15n * gwei, gwei]],
    [
      "a tip of your own stays",
      GAS * 15n * gwei,
      { maxPriorityFeePerGas: 3n * gwei },
      [15n * gwei, 3n * gwei],
    ],
    [
      "a cap of your own that fits",
      GAS * 15n * gwei,
      { maxFeePerGas: 15n * gwei },
      [15n * gwei, gwei],
    ],
  ] as const)("%s", ([, maxFee, fields, [cap, tip]]) => {
    const node = market();
    const { raws, onSigned } = signing();
    return Effect.gen(function* () {
      yield* Tx.submit(payment, { fields, onSigned, ...(maxFee && { maxFee }) });
      assert.deepStrictEqual([node.taken[0]!.cap, node.taken[0]!.tip], [cap, tip]);
      if (maxFee !== undefined) assert.isAtMost(Number(total(raws) - maxFee), 0);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect.each([
    ["the base fee", {}, GAS * 10n * gwei - 1n, GAS * 10n * gwei, "Send it later"],
    [
      "a cap of your own",
      { maxFeePerGas: 16n * gwei },
      GAS * 15n * gwei,
      GAS * 16n * gwei,
      "Lower",
    ],
    [
      "a tip of your own",
      { maxPriorityFeePerGas: 16n * gwei },
      GAS * 15n * gwei,
      GAS * 16n * gwei,
      "Lower",
    ],
    [
      "a gas price of your own",
      { gasPrice: 16n * gwei },
      GAS * 15n * gwei,
      GAS * 16n * gwei,
      "Lower",
    ],
    [
      "the price of a legacy transaction",
      { type: "legacy" },
      GAS * 10n * gwei,
      GAS * (10n * gwei + 1n),
      "later",
    ],
    ["a gas limit of your own", { gas: 100_000n }, 10n ** 14n, 10n ** 15n, "later"],
  ] as const)("%s does not fit: nothing is signed", ([, fields, maxFee, fee, advice]) => {
    const node = market();
    const { raws, onSigned } = signing();
    return Effect.gen(function* () {
      const error = yield* Effect.flip(Tx.send(payment, { fields, maxFee, onSigned }));
      tooHigh(error, fee, maxFee);
      assert.include(error.message, "nothing was signed");
      assert.include(error.message, advice);
      assert.isTrue(Tx.isUnsent(error));
      assert.deepStrictEqual([raws.length, node.sent.length], [0, 0]);
      const next = yield* Tx.submit(payment);
      assert.deepStrictEqual((next as Tx.Transactions).nonces, [0]);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("the value of the call is not in it", () => {
    const node = market();
    return Effect.gen(function* () {
      yield* Tx.submit(pay(bob.address, 10n ** 18n), { maxFee: FREE });
      assert.strictEqual(node.taken.length, 1);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("what was set and does not fit is found before the node is asked for a fee", () => {
    const node = market();
    return Effect.gen(function* () {
      const fields = { gas: 100_000n, maxFeePerGas: 20n * gwei };
      const error = yield* Effect.flip(Tx.submit(payment, { fields, maxFee: 10n ** 15n }));
      tooHigh(error, 2n * 10n ** 15n, 10n ** 15n);
      assert.notInclude(node.asked, "eth_getBlockByNumber");
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("beside a `maxGasPrice`, both hold: piped, as a key, or one of each", () =>
    Effect.gen(function* () {
      const cap = <E, R>(submit: Effect.Effect<Tx.Pending, E, R>) => {
        const node = market();
        return Effect.map(submit, () => node.taken[0]!.cap / gwei).pipe(
          Effect.provide(Alice),
          node.provide,
        );
      };
      const [low, high] = [GAS * 12n * gwei, GAS * 18n * gwei];
      const caps = yield* Effect.all([
        cap(Tx.submit(payment, { maxFee: low, maxGasPrice: 15n * gwei })),
        cap(Tx.submit(payment, { maxFee: high, maxGasPrice: 15n * gwei })),
        cap(Tx.submit(payment, { maxFee: low }).pipe(Tx.maxGasPrice(15n * gwei))),
        cap(Tx.submit(payment, { maxGasPrice: 15n * gwei }).pipe(Tx.maxFee(low))),
        cap(Tx.submit(payment).pipe(Tx.maxFee(low), Tx.maxGasPrice(15n * gwei))),
        // the key wins over the pipe
        cap(Tx.submit(payment, { maxFee: high }).pipe(Tx.maxFee(low))),
      ]);
      assert.deepStrictEqual(caps, [12n, 15n, 12n, 12n, 12n, 18n]);
    }),
  );
});

describe("several calls from a key, under a `maxFee`", { concurrent: true }, () => {
  const three = [payment, payment, payment];
  const gas = 30_000n;

  it.effect("are added up before the first signature", () => {
    const node = market();
    const { raws, onSigned } = signing();
    return Effect.gen(function* () {
      const maxFee = 3n * gas * 12n * gwei;
      yield* Tx.submit(three, { fields: { gas }, maxFee, onSigned });
      assert.deepStrictEqual(
        node.taken.map(({ cap }) => cap),
        [12n * gwei, 12n * gwei, 12n * gwei],
      );
      assert.strictEqual(total(raws), maxFee);
      // two of them fit, and none goes
      const less = 3n * gas * 10n * gwei - 1n;
      const error = yield* Effect.flip(
        Tx.submit(three, { fields: { gas }, maxFee: less, onSigned }),
      );
      tooHigh(error, 3n * gas * 10n * gwei, less);
      assert.deepStrictEqual([raws.length, node.taken.length], [3, 3]);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("one whose fee is set takes its part, and the others what is left", () => {
    const node = market();
    const { raws, onSigned } = signing();
    return Effect.gen(function* () {
      const fields = [{ gas, maxFeePerGas: 30n * gwei }, { gas }, { gas: 2n * gas }];
      const maxFee = 75n * gas * gwei;
      yield* Tx.submit(three, { fields, maxFee, onSigned });
      assert.deepStrictEqual(
        node.taken.map(({ cap }) => cap),
        [30n * gwei, 15n * gwei, 15n * gwei],
      );
      assert.strictEqual(total(raws), maxFee);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("one by one, the blobs of a receipt were paid too", () => {
    const node = market();
    const { raws, onSigned } = signing();
    return Effect.gen(function* () {
      const maxFee = GAS * 12n * gwei;
      const sending = Tx.send([payment, payment], { batch: "never", maxFee, onSigned }).pipe(
        Effect.updateService(Transport.Transport, (transport) => ({
          ...transport,
          request: (method, params) =>
            Effect.map(transport.request(method, params), (answer) =>
              method === "eth_getTransactionReceipt" && answer !== null
                ? { ...(answer as object), blobGasUsed: "0x20000", blobGasPrice: "0x64" }
                : answer,
            ),
        })),
      );
      assert.isTrue(Result.isSuccess(yield* mining(node, sending)));
      assert.strictEqual(mostOf(raws[1]!) / GAS, (maxFee - GAS - 131_072n * 100n) / GAS);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("one by one, each has what the receipts before it left", () => {
    const node = market();
    const { raws, onSigned } = signing();
    return Effect.gen(function* () {
      // the receipts say 1 wei a unit of gas, of 21,000
      const spent = GAS;
      const maxFee = GAS * 12n * gwei;
      const sent = yield* mining(node, Tx.send(three, { batch: "never", maxFee, onSigned }));
      assert.isTrue(Result.isSuccess(sent));
      assert.deepStrictEqual(
        raws.map((raw) => mostOf(raw) / GAS),
        [maxFee, maxFee - spent, maxFee - 2n * spent].map((left) => left / GAS),
      );
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect(
    "one by one, what is left does not fit: it says what was sent, and for how much",
    () => {
      const node = market();
      const { raws, onSigned } = signing();
      return Effect.gen(function* () {
        const maxFee = GAS * 10n * gwei + 1n;
        const sent = yield* mining(node, Tx.send(three, { batch: "never", maxFee, onSigned }));
        assert(Result.isFailure(sent) && sent.failure._tag === "TxPartial");
        const { cause, failedAt, receipts, message } = sent.failure;
        assert.deepStrictEqual([raws.length, failedAt, receipts.length], [1, 1, 1]);
        assert(cause._tag === "SignerError");
        assert.deepStrictEqual(cause.reason, {
          _tag: "FeeTooHigh",
          fee: GAS * 10n * gwei + GAS,
          maxFee,
        });
        assert.include(cause.message, "21000 wei of it for what was sent already");
        assert.include(message, cause.message);
      }).pipe(Effect.provide(Alice), node.provide);
    },
  );

  it.effect.each([
    ["a cap", {}],
    ["a gas price", { gasPrice: 21n * gwei }],
  ] as const)(
    "a receipt that says no price: it counts at the one that was signed, %s",
    ([, own]) => {
      const node = market();
      const { raws, onSigned } = signing();
      return Effect.gen(function* () {
        const maxFee = 2n * FREE + GAS * 9n * gwei;
        const fields = [own, own, {}];
        const sending = Tx.send(three, { batch: "never", maxFee, onSigned, fields });
        const sent = yield* mining(node, sending);
        assert(Result.isFailure(sent) && sent.failure._tag === "TxPartial");
        const { cause, failedAt } = sent.failure;
        assert.deepStrictEqual([raws.length, failedAt], [2, 2]);
        tooHigh(cause, 2n * FREE + GAS * 10n * gwei, maxFee);
        assert.isTrue(total(raws) <= maxFee);
      }).pipe(Effect.provide(Alice), priceless(node));
    },
  );
});

describe("what a transaction carries is in its `maxFee`", { concurrent: true }, () => {
  /** The same node, where a unit of blob gas costs a gwei. */
  const withBlobs = () => {
    const node = market();
    const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.updateService(Transport.Transport, (transport) => ({
          ...transport,
          request: (method, params) =>
            method === "eth_blobBaseFee"
              ? Effect.succeed("0x3b9aca00")
              : method === "eth_sendRawTransaction"
                ? Effect.succeed(`0x${"11".repeat(32)}`)
                : transport.request(method, params),
        })),
        node.provide,
      );
    return { ...node, provide };
  };

  it.effect("its blobs", () => {
    const node = withBlobs();
    const { raws, onSigned } = signing();
    return Effect.gen(function* () {
      const sidecar = yield* sidecarOf(blob);
      // twice what they cost now
      const blobs = 131_072n * 2n * gwei;
      const maxFee = blobs + GAS * 13n * gwei;
      const { transaction } = yield* parsed(
        Tx.submit(payment, { fields: { sidecar }, maxFee, onSigned }),
        raws,
      );
      assert.strictEqual(transaction.maxFeePerGas, 13n * gwei);
      const less = blobs + GAS * 10n * gwei - 1n;
      const error = yield* Effect.flip(Tx.submit(payment, { fields: { sidecar }, maxFee: less }));
      tooHigh(error, less + 1n, less);
      const cost = yield* Tx.estimate(payment, { fields: { sidecar }, maxFee });
      assert.strictEqual(cost.maxFee, maxFee);
      const two = yield* sidecarOf(blob, second);
      const both = yield* Effect.flip(Tx.submit(payment, { fields: { sidecar: two }, maxFee }));
      tooHigh(both, 2n * blobs + GAS * 10n * gwei, maxFee);
      // set, and too much by themselves: nobody is asked
      const dear = { sidecar, maxFeePerBlobGas: 9n * gwei };
      const early = yield* Effect.flip(Tx.submit(payment, { fields: dear, maxFee }));
      tooHigh(early, 131_072n * 9n * gwei, maxFee);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("a blob price that does not fit: yours is to be lowered, and another one falls", () => {
    const node = withBlobs();
    return Effect.gen(function* () {
      const sidecar = yield* sidecarOf(blob);
      const maxFee = 131_072n * gwei;
      const says = (fields: Tx.Fields) =>
        Effect.map(Effect.flip(Tx.submit(payment, { fields, maxFee })), ({ message }) =>
          message.slice(message.indexOf("signed. ") + 8),
        );
      assert.strictEqual(yield* says({ sidecar }), "Send it later, or raise it");
      assert.strictEqual(
        yield* says({ sidecar, maxFeePerBlobGas: 2n * gwei }),
        "Lower the fee or the gas, or raise it",
      );
    }).pipe(Effect.provide(Alice), node.provide);
  });

  /** What was signed last, read by this library: viem reads no blobs of this form. */
  const parsed = <E, R>(submit: Effect.Effect<unknown, E, R>, raws: ReadonlyArray<Hex.Hex>) =>
    Effect.flatMap(submit, () =>
      Effect.flatMap(Blob.detach(raws.at(-1)!), ({ raw }) => Transaction.parse(raw)),
    );

  it.effect("its authorization, and the gas that it takes", () => {
    const node = market();
    const { raws, onSigned } = signing();
    return Effect.gen(function* () {
      const free = yield* Tx.estimate(payment).pipe(Tx.delegate(simple7702.address));
      const { gas } = free.fields[0]!;
      assert.isAbove(Number(gas), Number(GAS));
      const maxFee = gas * 12n * gwei;
      yield* Tx.submit(payment, { maxFee, onSigned }).pipe(Tx.delegate(simple7702.address));
      assert.strictEqual(total(raws), maxFee);
      const { raw } = yield* Signer.signTransaction(payment, { deployedLater: true }).pipe(
        Tx.delegate(simple7702.address),
        Tx.maxFee(maxFee),
      );
      assert.strictEqual(mostOf(raw), maxFee);
      const less = gas * 10n * gwei - 1n;
      const refusals = yield* Effect.all([
        Effect.flip(Tx.submit(payment, { maxFee: less, onSigned })),
        Effect.flip(Signer.signTransaction(payment, { deployedLater: true })),
      ]).pipe(Tx.delegate(simple7702.address), Tx.maxFee(less));
      for (const refusal of refusals) tooHigh(refusal, less + 1n, less);
      assert.strictEqual(raws.length, 1);
    }).pipe(Effect.provide(Alice), node.provide);
  });
});

describe("the empty transaction that takes a nonce nobody uses", { concurrent: true }, () => {
  /** A payment that the node refuses, while another one goes out above it. */
  const refusedBelow = (options: Tx.SubmitOptions) => {
    const node = market();
    const nonces = Signer.Nonces.pipelined({ inFlight: 2, gap: "fill" });
    const fate: Ledger.Fate = { ...node.state, refuses: true, answersIn: 1_000 };
    return Effect.gen(function* () {
      const last = yield* Tx.submit(payment, options).pipe(
        Effect.provideService(Ledger.OwnFate, fate),
        Effect.exit,
        Effect.forkChild,
      );
      yield* TestClock.adjust("100 millis");
      yield* Tx.submit(payment);
      fate.refuses = false;
      yield* TestClock.adjust("2 seconds");
      yield* Fiber.join(last);
      return node.taken.find(({ nonce }) => nonce === 0);
    }).pipe(Effect.provide(Signer.privateKey(keyOf(alice), { nonces })), node.provide);
  };

  it.effect("has what the refused one leaves", () =>
    Effect.gen(function* () {
      const maxFee = GAS * 12n * gwei;
      assert.deepInclude(yield* refusedBelow({ maxFee }), { value: 0n, cap: 12n * gwei });
      // the refused one took less gas than an empty one does
      assert.isUndefined(
        yield* refusedBelow({ maxFee: 5_000n * 12n * gwei, fields: { gas: 5_000n } }),
      );
    }),
  );

  /** A node, signers of one account that send at once, and what each signature and each hole took. */
  const crowded = () => {
    const node = market();
    const { raws, onSigned } = signing();
    const nonces = Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" });
    const fate = (own: Partial<Ledger.Fate>): Ledger.Fate => ({ ...node.state, ...own });
    const as = (own: Ledger.Fate) => Effect.provideService(Ledger.OwnFate, own);
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provide(Signer.privateKey(keyOf(alice), { nonces })), node.provide);
    const empties = () => node.taken.filter(({ value }) => value === 0n).map(({ cap }) => cap);
    const all = () => empties().reduce((sum, cap) => sum + GAS * cap, total(raws));
    return { node, onSigned, fate, as, run, empties, all };
  };
  const refuses = { refuses: true, answersIn: 100 };
  const fields = { gas: GAS, maxFeePerGas: 12n * gwei };

  it.effect.each([
    ["nothing is left", 12n, []],
    ["less than the base fee is left", 21n, []],
    ["what is left", 23n, [11n]],
    ["one of two, which takes it all", 12n + 23n, [21n], 2],
    ["both", 12n + 42n, [21n, 21n], 2],
    ["two of three, which take it all", 12n + 42n, [21n, 21n], 3],
  ] as const)("beside the one that went out: %s", ([, most, caps, holes = 1]) => {
    const { onSigned, fate, as, run, empties, all } = crowded();
    return Effect.gen(function* () {
      const maxFee = most * GAS * gwei;
      for (let hole = 0; hole < holes; hole++) {
        yield* Effect.forkChild(Effect.exit(Tx.submit(payment).pipe(as(fate(refuses)))));
      }
      yield* TestClock.adjust("50 millis");
      const last = yield* Effect.forkChild(
        Tx.submit(payment, { maxFee, fields, onSigned }).pipe(as(fate({ answersIn: 1_000 }))),
      );
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(last);
      assert.deepStrictEqual(
        empties(),
        caps.map((cap) => cap * gwei),
      );
      assert.isTrue(all() <= maxFee);
    }).pipe(run);
  });

  it.effect.each([
    ["nothing is left", 21n, []],
    ["what is left", 23n, [11n]],
  ] as const)("beside one that was signed again at another nonce: %s", ([, most, caps]) => {
    const { node, fate, as, run, empties } = crowded();
    return Effect.gen(function* () {
      const own = fate({ answersIn: 300 });
      let signed = 0;
      // another program of the account takes its nonce, just before it leaves
      const onSigned = () => Effect.sync(() => void (signed++ === 0 && node.elsewhere(500n)));
      const sending = yield* Effect.forkChild(
        Tx.submit(payment, { maxFee: most * GAS * gwei, fields, onSigned }).pipe(as(own)),
      );
      yield* TestClock.adjust("50 millis");
      // what has the next one is refused once the first is signed again above it
      yield* Effect.forkChild(
        Effect.exit(Tx.submit(payment).pipe(as(fate({ refuses: true, answersIn: 1_000 })))),
      );
      yield* TestClock.adjust("200 millis");
      own.answersIn = 2_000;
      yield* TestClock.adjust("9 seconds");
      yield* Fiber.join(sending);
      assert.deepStrictEqual([signed, node.taken.map(({ nonce }) => nonce)[0]], [2, 2]);
      assert.deepStrictEqual(
        empties(),
        caps.map((cap) => cap * gwei),
      );
    }).pipe(run);
  });

  it.effect("below a delegation, which has that much less once it is signed again", () => {
    const { node, onSigned, fate, as, run, empties } = crowded();
    /** The most that each signature of the delegation takes. */
    const signed: Array<bigint> = [];
    let isGapped = true;
    // the node takes nothing of an account that delegates above a gap, and says so
    const strict = Effect.updateService(Transport.Transport, (transport) => ({
      ...transport,
      request: (method, params) => {
        const [raw = ""] = params as ReadonlyArray<string>;
        if (method !== "eth_sendRawTransaction" || !raw.startsWith("0x04") || !isGapped) {
          return transport.request(method, params);
        }
        if (empties().length > 0) {
          // the empty one is mined, and another program takes the nonce after it in dearer blocks
          isGapped = false;
          node.mine();
          node.elsewhere(500n);
          node.state.base = 15n * gwei;
          return transport.request(method, params);
        }
        return Effect.fail(refusal("gapped-nonce tx from delegated accounts"));
      },
    }));
    return Effect.gen(function* () {
      const { gas } = (yield* Tx.estimate(payment).pipe(Tx.delegate(simple7702.address)))
        .fields[0]!;
      const maxFee = (gas + GAS) * 21n * gwei;
      yield* Effect.forkChild(
        Effect.exit(Tx.submit(payment).pipe(as(fate({ refuses: true, answersIn: 300 })))),
      );
      yield* TestClock.adjust("50 millis");
      const sending = yield* Effect.forkChild(
        Tx.submit(payment, {
          maxFee,
          onSigned: (one) =>
            Effect.andThen(
              onSigned(one),
              Effect.sync(() => signed.push(mostOf(one.raw))),
            ),
        }).pipe(Tx.delegate(simple7702.address), as(fate({}))),
      );
      yield* TestClock.adjust("20 seconds");
      yield* Fiber.join(sending);
      assert.deepStrictEqual(empties(), [21n * gwei]);
      assert.deepStrictEqual(signed, [gas * 21n * gwei, gas * 21n * gwei]);
    }).pipe(strict, run);
  });

  it.effect("in the place of the second of a list, beside the first", () => {
    const { onSigned, fate, as, run, empties } = crowded();
    return Effect.gen(function* () {
      const own = fate({ answersIn: 500 });
      const maxFee = 24n * GAS * gwei;
      const list = yield* Effect.forkChild(
        Effect.exit(Tx.submit([payment, payment], { maxFee, fields, onSigned }).pipe(as(own))),
      );
      yield* TestClock.adjust("100 millis");
      own.refuses = true;
      yield* TestClock.adjust("500 millis");
      // it takes the nonce above the one that is refused
      yield* Tx.submit(payment);
      own.refuses = false;
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(list);
      assert.deepStrictEqual(empties(), [12n * gwei]);
    }).pipe(run);
  });

  it.effect("the next part of a list has that much less", () => {
    const { node, onSigned, fate, as, run, empties, all } = crowded();
    return Effect.gen(function* () {
      yield* Effect.forkChild(Effect.exit(Tx.submit(payment).pipe(as(fate(refuses)))));
      yield* TestClock.adjust("50 millis");
      const maxFee = 24n * GAS * gwei;
      const maxGasPrice = 12n * gwei;
      const sending = Tx.send([payment, payment], {
        batch: "never",
        maxFee,
        maxGasPrice,
        onSigned,
      }).pipe(as(fate({ answersIn: 1_000 })));
      assert.isTrue(Result.isSuccess(yield* mining(node, sending)));
      assert.deepStrictEqual(empties(), [12n * gwei]);
      // the first took 1 wei for a unit of gas in the end, and not 12 gwei
      const spare = GAS * 12n * gwei - GAS;
      assert.isTrue(all() - spare <= maxFee);
    }).pipe(run);
  });

  it.effect("one that comes once the next part is signed is not sent", () => {
    const { node, onSigned, fate, as, run, all } = crowded();
    return Effect.gen(function* () {
      const maxFee = 34n * GAS * gwei;
      const sending = yield* Effect.forkChild(
        Effect.result(
          Tx.send([payment, payment], {
            batch: "never",
            maxFee,
            fields: { gas: GAS, maxFeePerGas: 13n * gwei },
            onSigned,
          }).pipe(as(fate({ answersIn: 1_500 }))),
        ),
      );
      yield* TestClock.adjust("100 millis");
      // cut on its way: whether it arrives is seen later, and its nonce is a hole then
      yield* Effect.forkChild(
        Effect.exit(Tx.submit(payment, { timeout: "1 second" }).pipe(as(fate({ loses: true })))),
      );
      yield* TestClock.adjust("100 millis");
      yield* Tx.submit(payment);
      for (let round = 0; round < 40; round++) {
        yield* TestClock.adjust("500 millis");
        if (round % 4 === 3) node.mine();
      }
      const spare = GAS * 13n * gwei - GAS;
      assert.isTrue(all() - spare <= maxFee, `${(all() - spare) / GAS / gwei}`);
      yield* Fiber.interrupt(sending);
    }).pipe(run);
  });
});

describe("Tx.speedUp and Tx.cancel, under a `maxFee`", { concurrent: true }, () => {
  it.effect.each(["speedUp", "cancel"] as const)("Tx.%s: the raise is what fits", (verb) => {
    const node = market();
    return Effect.gen(function* () {
      const first = yield* Tx.submit(payment, { maxFee: GAS * 12n * gwei });
      const second = yield* Tx[verb](first, { maxFee: GAS * 15n * gwei });
      assert.strictEqual(node.taken[1]!.cap, 15n * gwei);
      // a tenth more does not fit: what was sent stands
      const maxFee = GAS * 16n * gwei;
      const error = yield* Effect.flip(Tx[verb](second, { maxFee }));
      tooHigh(error, GAS * 16_500_000_000n, maxFee);
      assert.include(error.message, "still stands");
      assert.isFalse(Tx.isUnsent(error));
      const own = { maxFeePerGas: 30n * gwei, maxPriorityFeePerGas: 2n * gwei };
      const dear = yield* Effect.flip(Tx[verb](second, { fees: own }).pipe(Tx.maxFee(maxFee)));
      tooHigh(dear, GAS * 30n * gwei, maxFee);
      assert.include(dear.message, "Lower the fee");
      assert.strictEqual(node.taken.length, 2);
      // both maxima hold
      yield* Tx[verb](second, { maxFee: GAS * 40n * gwei, maxGasPrice: 17n * gwei });
      yield* Tx[verb](second, { maxFee: GAS * 19n * gwei, maxGasPrice: 40n * gwei });
      assert.deepStrictEqual(
        node.taken.slice(2).map(({ cap }) => cap),
        [17n * gwei, 19n * gwei],
      );
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("those of a list are added up, and none goes when they do not fit", () => {
    const node = market();
    return Effect.gen(function* () {
      const fields = [
        { gas: GAS, maxFeePerGas: 10n * gwei },
        { gas: 2n * GAS, maxFeePerGas: 20n * gwei },
      ];
      const sent = yield* Tx.submit([payment, payment], { fields });
      // the least that a node takes: 11 and 22
      const least = GAS * 11n * gwei + 2n * GAS * 22n * gwei;
      const error = yield* Effect.flip(Tx.speedUp(sent, { maxFee: least - 1n }));
      tooHigh(error, least, least - 1n);
      assert.strictEqual(node.taken.length, 2);
      const maxFee = least + 3n * GAS * 100n;
      yield* Tx.speedUp(sent, { maxFee });
      const [first, second] = node.taken.slice(2);
      assert.isTrue(GAS * first!.cap + 2n * GAS * second!.cap <= maxFee);
      assert.isTrue(first!.cap >= 11n * gwei && second!.cap >= 22n * gwei);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect.each([
    ["speedUp", "what it paid", 1n],
    ["cancel", "what it paid", 1n],
    ["speedUp", "the most it could, when no price is said", 12n * gwei],
    ["cancel", "the most it could, when no price is said", 12n * gwei],
  ] as const)("Tx.%s: what is mined of a list counts for %s", ([verb, , price]) => {
    const node = market();
    return Effect.gen(function* () {
      const fields = { gas: GAS, maxFeePerGas: 12n * gwei };
      const sent = yield* Tx.submit([payment, payment, payment], { fields });
      // the first one is mined, and the node forgets the others
      for (const nonce of [2, 1]) node.forget(nonce);
      node.mine();
      assert.lengthOf(node.chain(), 1);
      // and a tenth more for the two that wait
      const least = GAS * (price + 2n * 13_200_000_000n);
      const error = yield* Effect.flip(Tx[verb](sent, { maxFee: least - 1n }));
      tooHigh(error, least, least - 1n);
      assert.include(error.message, "of it for what is mined already");
      assert.lengthOf(node.taken, 3);
      const raised = yield* Tx[verb](sent, { maxFee: least + 2n * GAS });
      assert.deepStrictEqual(
        node.taken.slice(3).map(({ cap }) => cap),
        [13_200_000_001n, 13_200_000_001n],
      );
      // once all is mined there is nothing to sign, whatever was paid
      node.mine();
      assert.strictEqual(yield* Tx[verb](raised, { maxFee: 1n }), raised);
    }).pipe(Effect.provide(Alice), price === 1n ? node.provide : priceless(node));
  });

  it.effect("what is mined of a list is in the sum when the raises alone would fit", () => {
    const node = market();
    return Effect.gen(function* () {
      const fields = { gas: GAS, maxFeePerGas: 12n * gwei };
      const sent = yield* Tx.submit([payment, payment], { fields });
      node.forget(1);
      node.mine();
      // no receipt from a node that is behind: 12 gwei for the first one, and 21 for the other
      const maxFee = GAS * 32n * gwei;
      yield* Tx.speedUp(sent, { maxFee });
      assert.strictEqual(node.taken.at(-1)!.cap, 20n * gwei);
    }).pipe(Effect.provide(Alice), receiptless, node.provide);
  });

  it.effect("what is mined of a list may be what was sent in its place", () => {
    const node = market();
    return Effect.gen(function* () {
      const fields = { gas: GAS, maxFeePerGas: 12n * gwei };
      const sent = yield* Tx.submit([payment, payment], { fields });
      const cancelled = yield* Tx.cancel(sent, { maxGasPrice: 14n * gwei });
      assert.deepStrictEqual(cancelled.hashes, (sent as Tx.Transactions).hashes);
      node.forget(1);
      node.mine();
      // the receipt says 1 wei
      yield* Tx.speedUp(cancelled, { maxFee: GAS * (16n * gwei + 1n) });
      assert.strictEqual(node.taken.at(-1)!.cap, 16n * gwei);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("raised once more for Besu, both maxima hold, beside what is mined", () => {
    const raised = (maxima: Tx.ReplaceOptions) => {
      const node = market();
      node.state.client = "besu";
      return Effect.gen(function* () {
        const fields = { gas: GAS, maxFeePerGas: 10_500_000_000n, maxPriorityFeePerGas: gwei };
        const sent = yield* Tx.submit([payment, payment], { fields });
        // the first one is mined, and the other waits all along
        node.forget(1);
        node.mine();
        yield* Tx.submit(payment, { fields: { ...fields, nonce: 1 } });
        yield* Effect.exit(Tx.speedUp(sent, maxima));
        // the raise that is refused, then the one with a tenth of the base fee in its tip
        return node.sent.slice(3).map(({ cap }) => cap);
      }).pipe(
        Effect.provideService(Tx.Fees, ({ base, tip }) => ({
          maxFeePerGas: base + tip,
          maxPriorityFeePerGas: tip,
        })),
        Effect.provide(Alice),
        receiptless,
        node.provide,
      );
    };
    return Effect.gen(function* () {
      const free = yield* raised({ maxFee: GAS * 100n * gwei });
      assert.lengthOf(free, 2);
      const [first, second] = free as [bigint, bigint];
      assert.isTrue(second > first);
      // the second one has room under neither
      const beside = { maxFee: GAS * (10_500_000_000n + second - 1n) };
      assert.deepStrictEqual(yield* raised(beside), [first]);
      const both = { maxFee: GAS * 100n * gwei, maxGasPrice: second - 1n };
      assert.deepStrictEqual(yield* raised(both), [first]);
    });
  });

  it.effect("a maximum for a unit of gas still holds, once the sum is made", () => {
    const node = market();
    return Effect.gen(function* () {
      const fields = [10n, 15n].map((cap) => ({ gas: GAS, maxFeePerGas: cap * gwei }));
      const sent = yield* Tx.submit([payment, payment], { fields });
      yield* Tx.speedUp(sent, { maxGasPrice: 17n * gwei, maxFee: 32n * GAS * gwei });
      assert.deepStrictEqual(
        node.taken.slice(2).map(({ cap }) => cap),
        [13_250_000_000n, 17n * gwei],
      );
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect.each([
    ["none has room to pay the base fee twice", 23_200n],
    ["the first one alone has", 24_040n],
    ["both have", 24_300n],
  ] as const)("raised once more for Besu, a list is still under it: %s", ([, milli]) => {
    const node = market();
    node.state.client = "besu";
    return Effect.gen(function* () {
      const old = { gas: GAS, maxFeePerGas: 10_500_000_000n, maxPriorityFeePerGas: gwei };
      const sent = yield* Tx.submit([payment, payment], { fields: old });
      const maxFee = (milli * GAS * gwei) / 1_000n;
      yield* Effect.exit(Tx.speedUp(sent, { maxFee }));
      const caps = [0, 1].map((nonce) => node.at(nonce)!.cap);
      assert.isTrue((caps[0]! + caps[1]!) * GAS <= maxFee);
      if (milli > 24_000n) assert.isAbove(node.taken.length, 2);
    }).pipe(
      // what pays the base fee of now, and no more
      Effect.provideService(Tx.Fees, ({ base, tip }) => ({
        maxFeePerGas: base + tip,
        maxPriorityFeePerGas: tip,
      })),
      Effect.provide(Alice),
      node.provide,
    );
  });

  it.effect("raised once more for Besu, it is still under it", () =>
    Effect.gen(function* () {
      const raised = (maxFee: bigint) => {
        const node = market();
        node.state.client = "besu";
        return Effect.gen(function* () {
          const first = yield* Tx.submit(payment);
          const outcome = yield* Effect.result(Tx.speedUp(first, { maxFee }));
          return { outcome, caps: node.sent.map(({ cap }) => cap) };
        }).pipe(Effect.provide(Alice), node.provide);
      };
      for (const maxFee of [GAS * 23_200_000_000n, GAS * 24n * gwei, GAS * 100n * gwei]) {
        const { caps } = yield* raised(maxFee);
        for (const cap of caps) assert.isTrue(cap * GAS <= maxFee);
      }
    }),
  );
});

describe("what is priced and not sent, under a `maxFee`", { concurrent: true }, () => {
  it.effect("the fields that are given fit, or it fails the same", () => {
    const node = market();
    return Effect.gen(function* () {
      const maxFee = GAS * 14n * gwei;
      const cost = yield* Tx.estimate(payment, { maxFee });
      assert.strictEqual(cost.maxFee, maxFee);
      assert.strictEqual(cost.fee, GAS * 11n * gwei);
      assert.strictEqual(cost.fields[0].maxFeePerGas, 14n * gwei);
      const low = yield* Tx.estimate(payment, { maxFee: GAS * 10n * gwei });
      assert.strictEqual(low.fee, GAS * 10n * gwei);
      const prepared = yield* Tx.prepare(payment).pipe(Tx.maxFee(maxFee));
      assert.strictEqual(prepared.maxFeePerGas, 14n * gwei);
      const { raw } = yield* Signer.signTransaction(payment).pipe(Tx.maxFee(maxFee));
      assert.strictEqual(mostOf(raw), maxFee);
      const less = GAS * 10n * gwei - 1n;
      const refusals = yield* Effect.all([
        Effect.flip(Tx.estimate(payment)),
        Effect.flip(Tx.prepare(payment)),
        Effect.flip(Signer.signTransaction(payment)),
      ]).pipe(Tx.maxFee(less));
      for (const refusal of refusals) tooHigh(refusal, less + 1n, less);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("what an estimate shows is what a send then holds", () => {
    const node = market();
    const { raws, onSigned } = signing();
    return Effect.gen(function* () {
      const { maxFee } = yield* Tx.estimate(payment);
      node.state.base = 15n * gwei;
      yield* Tx.submit(payment, { maxFee, onSigned });
      assert.strictEqual(total(raws), maxFee);
    }).pipe(Effect.provide(Alice), node.provide);
  });
});

describe("Tx.sendOnce, under a `maxFee`", { concurrent: true }, () => {
  const once = (key: string, maxFee: bigint) =>
    Effect.flatMap(
      Effect.forkChild(Effect.result(Tx.sendOnce(payment, { key, maxFee, timeout: "1 minute" }))),
      (sending) => Effect.andThen(TestClock.adjust("1 minute"), Fiber.join(sending)),
    );

  it.effect("the mark of the key stays in fees that fit", () =>
    Effect.gen(function* () {
      const maxFee = GAS * 12n * gwei;
      const fees = yield* Effect.forEach(["first", "second"], (key) => {
        const node = market();
        const { Table } = table();
        return Effect.gen(function* () {
          yield* once(key, maxFee);
          const { cap, tip } = node.taken[0]!;
          assert.isTrue(GAS * cap <= maxFee && cap > 12n * gwei - 2n ** 24n && tip <= cap);
          assert.strictEqual(
            Mark.read({ maxFeePerGas: cap, maxPriorityFeePerGas: tip }),
            Mark.of(key),
          );
          return cap;
        }).pipe(Effect.provide([Alice, Table]), node.provide);
      });
      assert.notStrictEqual(fees[0], fees[1]);
    }),
  );

  it.effect("no room for the mark: it fails, and what it says is enough", () => {
    const node = market();
    const { rows, Table } = table();
    return Effect.gen(function* () {
      const refused = yield* once("invoice-7", GAS * 10n * gwei);
      assert(Result.isFailure(refused) && refused.failure._tag === "SignerError");
      const { reason, message } = refused.failure;
      assert(reason._tag === "FeeTooHigh");
      assert.include(message, "Raise it");
      assert.notInclude(message, "later");
      assert.deepStrictEqual([rows.size, node.sent.length], [0, 0]);
      yield* once("invoice-7", reason.fee);
      assert.strictEqual(GAS * node.taken[0]!.cap, reason.fee);
    }).pipe(Effect.provide([Alice, Table]), node.provide);
  });

  it.effect("what was kept leaves as it was signed", () => {
    const node = market();
    const { Table } = table();
    return Effect.gen(function* () {
      node.state.loses = true;
      yield* once("invoice-7", FREE * 2n);
      const [kept] = node.sent;
      node.state.loses = false;
      yield* once("invoice-7", GAS);
      assert.isAbove(node.taken.length, 0);
      for (const { hash } of node.taken) assert.strictEqual(hash, kept!.hash);
    }).pipe(Effect.provide([Alice, Table]), node.provide);
  });
});

describe("what an operation took of the `maxFee` of a list", { concurrent: true }, () => {
  const word = (value: bigint) => value.toString(16).padStart(64, "0");
  const [own, other] = [`0x${"0a".repeat(32)}`, `0x${"0b".repeat(32)}`] as const;
  /** The event of the entry point: the nonce, whether it succeeded, what it cost, and its gas. */
  const ran = (id: string, cost: bigint, words = [1n, 1n, cost, 9n ** 20n]) => ({
    topics: [`0x${"49".repeat(32)}`, id],
    data: `0x${words.map(word).join("")}`,
  });

  it.effect.each([
    ["what its event says", [ran(own, 500n)], 500n],
    ["not what another one cost", [ran(other, 900n), ran(own, 500n)], 500n],
    ["not another event that has its hash", [ran(own, 500n), ran(own, 0n, [900n])], 500n],
    ["the most of two", [ran(own, 500n), ran(own, 900n), ran(own, 1n)], 900n],
    ["all of the bundle, without one", [ran(other, 900n)], 21_000n],
  ] as const)("%s", ([, logs, cost]) => {
    const node = market();
    return Effect.gen(function* () {
      const { hashes } = (yield* Tx.submit(payment)) as Tx.Transactions;
      node.mine();
      const receipt = Option.getOrThrow(yield* Tx.receipt(hashes[0]!));
      const receipts = [{ ...receipt, logs: logs as never }];
      const signer = scripted({
        account: alice.address,
        capsFees: () => Effect.succeed(true),
        submit: ({ from, chainId }) =>
          Effect.succeed({ _tag: "Handle", kind: "test", id: own, from, chainId }),
        status: () => Effect.succeed({ _tag: "Included", hashes, receipts }),
      });
      yield* Tx.send([payment, payment], { batch: "never", maxFee: FREE }).pipe(signer.provide);
      assert.deepStrictEqual(
        signer.asked.submits.map(({ maxFee }) => maxFee),
        [FREE, FREE - cost],
      );
    }).pipe(Effect.provide(Alice), node.provide);
  });
});

describe("a signer that holds no `maxFee`", { concurrent: true }, () => {
  it.effect("is a wallet, which is asked nothing", () => {
    const node = market();
    const wallet = scripted({});
    const { rows, Table } = table();
    return Effect.gen(function* () {
      const refusals = yield* Effect.all([
        Effect.flip(Tx.send(payment)),
        Effect.flip(Tx.submit(payment)),
        Effect.flip(Tx.sendOnce(payment, { key: "invoice-7" })),
        Effect.flip(Signer.signTransaction(payment)),
      ]);
      for (const error of refusals) {
        assert(error._tag === "TxUnsupported");
        assert.include(error.message, "`maxFee`");
      }
      assert.deepStrictEqual(wallet.asked, { capabilities: [], submits: [] });
      assert.strictEqual(rows.size, 0);
    }).pipe(Tx.maxFee(FREE), wallet.provide, Effect.provide(Table), node.provide);
  });
});

describe("TestSigner, under a `maxFee`", { concurrent: true }, () => {
  const One = TestSigner.layer({ accounts: [alice.address], unattended: true });
  const Whole = TestSigner.layer({ accounts: [alice.address], atomic: "supported" });

  it.effect("sends what a key sends, or nothing", () =>
    Effect.gen(function* () {
      for (const [Layer, calls] of [
        [One, [payment]],
        [Whole, [payment, payment]],
      ] as const) {
        const node = unlocked();
        yield* Effect.gen(function* () {
          const fields = { gas: 50_000n };
          yield* Tx.submit(calls, { fields, maxFee: 50_000n * 12n * gwei });
          assert.strictEqual(BigInt(node.sent[0]!["maxFeePerGas"] as string), 12n * gwei);
          const less = 50_000n * 10n * gwei - 1n;
          tooHigh(yield* Effect.flip(Tx.submit(calls, { fields, maxFee: less })), less + 1n, less);
          assert.lengthOf(node.sent, 1);
        }).pipe(Effect.provide(Layer), node.provide);
      }
      // the gas is measured first, as a key does
      const node = unlocked();
      yield* Effect.gen(function* () {
        yield* Tx.submit(payment, { maxFee: GAS * 12n * gwei });
        assert.strictEqual(BigInt(node.sent[0]!["maxFeePerGas"] as string), 12n * gwei);
      }).pipe(Effect.provide(One), node.provide);
    }),
  );
});

describe("`limit`, the name of `maxGasPrice` before", { concurrent: true }, () => {
  it.effect(
    "is refused by each verb before anybody is asked, where nothing checked its type",
    () => {
      const node = market();
      const { rows, Table } = table();
      return Effect.gen(function* () {
        const sent = yield* Tx.submit(payment);
        const before = node.asked.length;
        const old: any = { limit: 15n * gwei, key: "invoice-7" };
        const refusals = yield* Effect.all([
          Effect.flip(Tx.send(payment, old)),
          Effect.flip(Tx.submit(payment, old)),
          Effect.flip(Tx.sendOnce(payment, old)),
          Effect.flip(Tx.estimate(payment, old)),
          Effect.flip(Tx.speedUp(sent, old)),
          Effect.flip(Tx.cancel(sent, old)),
          Effect.flip(Signer.signTransaction(payment, old)),
        ]);
        for (const error of refusals) {
          assert(error._tag === "TxUnsupported");
          assert.strictEqual(error.reason._tag, "InvalidOption");
          assert.include(error.message, "`maxGasPrice`");
          assert.include(error.message, "`maxFee`");
        }
        assert.deepStrictEqual([node.taken.length, node.asked.length, rows.size], [1, before, 0]);
        const late = yield* Effect.flip(Tx.prepare(payment, old));
        assert.strictEqual(late._tag, "TxUnsupported");
        // one that is `undefined` is not set
        yield* Tx.submit(payment, { limit: undefined } as never);
      }).pipe(Effect.provide([Alice, Table]), node.provide);
    },
  );
});

describe("a maximum that is no bigint", { concurrent: true }, () => {
  it.effect.each([
    ["maxFee", 400_000_000_000_000],
    ["maxFee", Number.NaN],
    ["maxFee", "0.0004"],
    ["maxFee", null],
    ["maxGasPrice", 15_000_000_000],
    ["maxGasPrice", "15"],
    ["maxGasPrice", null],
  ] as const)("`%s` of %s: each verb says so, and asks nobody", ([option, given]) => {
    const node = market();
    const { rows, Table } = table();
    return Effect.gen(function* () {
      const sent = yield* Tx.submit(payment);
      const before = node.asked.length;
      const maxima: any = { [option]: given, key: "invoice-7" };
      const refusals = yield* Effect.all([
        Effect.flip(Tx.send(payment, maxima)),
        Effect.flip(Tx.send([payment, payment], { ...maxima, batch: "never" })),
        Effect.flip(Tx.submit(payment, maxima)),
        Effect.flip(Tx.submit(payment).pipe(Tx[option](given as never))),
        Effect.flip(Tx.sendOnce(payment, maxima)),
        Effect.flip(Tx.estimate(payment, maxima)),
        Effect.flip(Tx.speedUp(sent, maxima)),
        Effect.flip(Tx.cancel(sent, maxima)),
        Effect.flip(Signer.signTransaction(payment, maxima)),
      ]);
      for (const error of refusals) {
        assert(error._tag === "TxUnsupported");
        assert.strictEqual(error.reason._tag, "InvalidOption");
        assert.include(error.message, `\`${option}\` is a bigint of wei`);
      }
      assert.deepStrictEqual([node.taken.length, node.asked.length, rows.size], [1, before, 0]);
      const late = yield* Effect.flip(Tx.prepare(payment, maxima));
      assert.strictEqual(late._tag, "TxUnsupported");
    }).pipe(Effect.provide([Alice, Table]), node.provide);
  });
});

describe("what `FeeTooHigh` says", { concurrent: true }, () => {
  it.effect.each([
    [
      GAS * 5n * gwei,
      {},
      "The fees take 0.00021 ether or more, and `maxFee` is 0.000105 ether: nothing was signed. Send it later, or raise it",
    ],
    [
      GAS * 5n * gwei,
      { maxFeePerGas: 6n * gwei },
      "The fees take 0.000126 ether or more, and `maxFee` is 0.000105 ether: nothing was signed. Lower the fee or the gas, or raise it",
    ],
    [
      7n,
      {},
      "The fees take 0.00021 ether or more, and `maxFee` is 7 wei: nothing was signed. Send it later, or raise it",
    ],
  ] as const)("%s", ([maxFee, fields, message]) => {
    const node = market();
    return Effect.gen(function* () {
      const error = yield* Effect.flip(Tx.submit(payment, { maxFee, fields }));
      assert.strictEqual(error.message, message);
    }).pipe(Effect.provide(Alice), node.provide);
  });
});
