import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Struct } from "effect";
import { TestClock } from "effect/testing";
import { parseTransaction } from "viem";
import * as Mark from "../../src/internal/mark.ts";
import { type Hex, Signer, Tx } from "../../src/index.ts";
import { MockProvider, TestSigner } from "../../src/testing.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import * as Ledger from "../signer/local/ledger.ts";
import { Alice, alice, bob, carol, keyOf, pay } from "../signer/local/kit.ts";
import { scripted } from "./kit.ts";
import { market, unlocked } from "./market.ts";
import { table } from "./table.ts";

// The most that is paid for a unit of gas. Everything here is read in what the node was sent.

const gwei = 10n ** 9n;
const payment = pay(bob.address, 7n);

/** Fails when it is no `GasPriceTooHigh`, with both numbers in what it says. */
const tooHigh = (error: unknown, gasPrice: bigint, maxGasPrice: bigint) => {
  assert.instanceOf(error, Signer.Error);
  assert.deepStrictEqual(error.reason, {
    _tag: "GasPriceTooHigh",
    gasPrice,
    maxGasPrice,
  });
  assert.include(error.message, `${Number(gasPrice) / 1e9} gwei`);
  assert.include(error.message, `${Number(maxGasPrice) / 1e9} gwei`);
  assert.isTrue(Tx.isUnsent(error));
};

describe("Tx.send with a `maxGasPrice`", { concurrent: true }, () => {
  it.effect.each([
    ["none", undefined, {}, [21n, 1n]],
    ["one that is not reached", 21n, {}, [21n, 1n]],
    ["one below the suggested cap", 15n, {}, [15n, 1n]],
    ["one at the base fee", 10n, {}, [10n, 1n]],
    ["a tip of your own", 15n, { maxPriorityFeePerGas: 3n * gwei }, [15n, 3n]],
    ["a cap of your own", 15n, { maxFeePerGas: 12n * gwei }, [12n, 1n]],
    ["both of your own, one at it", 15n, { maxFeePerGas: 15n * gwei }, [15n, 1n]],
  ] as const)("%s: the fees are those", ([, limit, fields, [cap, tip]]) => {
    const node = market();
    return Effect.gen(function* () {
      yield* Tx.submit(payment, { fields, ...(limit && { maxGasPrice: limit * gwei }) });
      const [sent] = node.taken;
      assert.deepStrictEqual([sent!.cap, sent!.tip], [cap * gwei, tip * gwei]);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("a suggested tip above it: the tip is no more than the cap", () => {
    const node = market(30n * gwei);
    return Effect.gen(function* () {
      yield* Tx.submit(payment, { maxGasPrice: 15n * gwei });
      assert.deepStrictEqual([node.taken[0]!.cap, node.taken[0]!.tip], [15n * gwei, 15n * gwei]);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect.each([
    ["the base fee", {}, 10n * gwei - 1n, 10n * gwei],
    ["the base fee, and not the cap", { maxFeePerGas: 5n * gwei }, 9n * gwei, 10n * gwei],
    ["the price of a legacy transaction", { type: "legacy" }, 10n * gwei, 10n * gwei + 1n],
    ["a cap of your own", { maxFeePerGas: 16n * gwei }, 15n * gwei, 16n * gwei],
    ["a tip of your own", { maxPriorityFeePerGas: 16n * gwei }, 15n * gwei, 16n * gwei],
    ["a gas price of your own", { gasPrice: 16n * gwei }, 15n * gwei, 16n * gwei],
  ] as const)("%s above it: nothing is signed", ([, fields, limit, fee]) => {
    const node = market();
    return Effect.gen(function* () {
      const saved: Array<Signer.Signed> = [];
      const onSigned = (signed: Signer.Signed) => Effect.sync(() => saved.push(signed));
      const error = yield* Effect.flip(Tx.send(payment, { fields, maxGasPrice: limit, onSigned }));
      tooHigh(error, fee, limit);
      assert.deepStrictEqual([saved.length, node.sent.length], [0, 0]);
      // no nonce is lost
      const next = yield* Tx.submit(payment);
      assert.deepStrictEqual((next as Tx.Transactions).nonces, [0]);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("a tip of your own above your own cap is refused, and not lowered to fit", () => {
    const node = market();
    return Effect.gen(function* () {
      const fields = { maxFeePerGas: 15n * gwei, maxPriorityFeePerGas: 16n * gwei };
      const errors = yield* Effect.all([
        Effect.flip(Tx.submit(payment, { fields })),
        Effect.flip(Tx.submit(payment, { fields, maxGasPrice: 15n * gwei })),
      ]);
      for (const error of errors) {
        assert.strictEqual(
          error.message,
          "maxPriorityFeePerGas, 16000000000, is above maxFeePerGas, 15000000000",
        );
        assert.isTrue(Tx.isUnsent(error));
      }
      assert.deepStrictEqual(node.sent, []);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("a fee of your own above it is found before the node is asked for one", () => {
    const node = market();
    return Effect.gen(function* () {
      const fields = [{}, { maxFeePerGas: 16n * gwei }];
      const calls = [payment, payment];
      const error = yield* Effect.flip(Tx.send(calls, { fields, maxGasPrice: 15n * gwei }));
      tooHigh(error, 16n * gwei, 15n * gwei);
      assert.notInclude(node.asked, "eth_getBlockByNumber");
      assert.deepStrictEqual(node.sent, []);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("the empty transaction that takes a nonce nobody uses is under it too", () => {
    const node = market();
    const nonces = Signer.Nonces.pipelined({ inFlight: 2, gap: "fill" });
    const fate: Ledger.Fate = { ...node.state, refuses: true, answersIn: 1_000 };
    return Effect.gen(function* () {
      const refused = yield* Tx.submit(payment).pipe(
        Effect.provideService(Ledger.OwnFate, fate),
        Tx.maxGasPrice(15n * gwei),
        Effect.exit,
        Effect.forkChild,
      );
      yield* TestClock.adjust("100 millis");
      fate.refuses = false;
      yield* Tx.submit(payment);
      yield* TestClock.adjust("2 seconds");
      yield* Fiber.join(refused);
      const filler = node.taken.find(({ nonce }) => nonce === 0);
      assert.deepInclude(filler, { to: alice.address.toLowerCase(), cap: 15n * gwei });
    }).pipe(Effect.provide(Signer.privateKey(keyOf(alice), { nonces })), node.provide);
  });
});

describe("Tx.maxGasPrice", { concurrent: true }, () => {
  it.effect("holds for every send, speed-up, estimate and signature inside", () => {
    const node = market();
    const limit = 15n * gwei;
    return Effect.gen(function* () {
      const call = yield* Tx.estimate(payment);
      assert.strictEqual(call.maxFee, limit * 21_000n);
      const signed = yield* Signer.signTransaction(payment);
      assert.strictEqual(parseTransaction(signed.raw).maxFeePerGas, limit);
      const delegates = Signer.signTransaction(payment, { deployedLater: true });
      const both = yield* delegates.pipe(Tx.delegate(simple7702.address));
      assert.strictEqual(parseTransaction(both.raw).maxFeePerGas, limit);

      const first = yield* Tx.submit(payment, { maxGasPrice: 13n * gwei });
      assert.strictEqual(node.taken[0]!.cap, 13n * gwei);
      const second = yield* Tx.speedUp(first);
      assert.strictEqual(node.taken[1]!.cap, limit);
      // a tenth more is not under it any more
      const error = yield* Effect.flip(Tx.cancel(second));
      assert(error._tag === "SignerError");
      assert.strictEqual(error.reason._tag, "ReplacementUnderpriced");
      yield* Tx.cancel(second, { maxGasPrice: 100n * gwei });
      assert.strictEqual(node.taken.length, 3);
    }).pipe(Tx.maxGasPrice(limit), Effect.provide(Alice), node.provide);
  });

  it.effect.each([
    ["speedUp", { maxFeePerGas: 30n * gwei }],
    ["speedUp", { maxPriorityFeePerGas: 30n * gwei }],
    ["cancel", { maxFeePerGas: 30n * gwei, maxPriorityFeePerGas: 2n * gwei }],
    ["cancel", { gasPrice: 30n * gwei }],
  ] as const)("Tx.%s with fees of its own above it: nothing is signed", ([verb, fees]) => {
    const node = market();
    const limit = 25n * gwei;
    const signed: Array<string> = [];
    const onSigned = ({ raw }: Signer.Signed) => Effect.sync(() => signed.push(raw));
    return Effect.gen(function* () {
      const first = yield* Tx.submit(payment);
      const refusals = yield* Effect.all([
        Effect.flip(Tx[verb](first, { fees, maxGasPrice: limit, onSigned })),
        Effect.flip(Tx[verb](first, { fees, onSigned }).pipe(Tx.maxGasPrice(limit))),
      ]);
      for (const refusal of refusals) {
        assert.instanceOf(refusal, Signer.Error);
        assert.deepStrictEqual(refusal.reason, {
          _tag: "GasPriceTooHigh",
          gasPrice: 30n * gwei,
          maxGasPrice: limit,
        });
        assert.include(refusal.message, "Lower the fee");
        // the payment is still out
        assert.isFalse(Tx.isUnsent(refusal));
      }
      assert.deepStrictEqual([signed.length, node.taken.length], [0, 1]);
      // at the limit they are paid, as they are
      const own = { maxFeePerGas: limit, maxPriorityFeePerGas: 2n * gwei };
      yield* Tx[verb](first, { fees: own, maxGasPrice: limit });
      assert.deepInclude(node.taken[1], { cap: limit, tip: 2n * gwei });
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("with the base fee above it, neither an estimate nor a signature is given", () => {
    const node = market();
    return Effect.gen(function* () {
      const delegates = Signer.signTransaction(payment, { deployedLater: true });
      const refusals = yield* Effect.all([
        Effect.flip(Tx.estimate(payment)),
        Effect.flip(Signer.signTransaction(payment)),
        Effect.flip(delegates.pipe(Tx.delegate(simple7702.address))),
      ]);
      for (const refusal of refusals) tooHigh(refusal, 10n * gwei, gwei);
    }).pipe(Tx.maxGasPrice(gwei), Effect.provide(Alice), node.provide);
  });
});

describe("a signer that does not pick its fees", { concurrent: true }, () => {
  /** The same signer, that says nothing of its fees. */
  const silent = <E>(signer: Layer.Layer<Signer.Signer | Signer.Sender, E>) =>
    Layer.merge(
      Layer.effect(Signer.Signer)(Signer.Signer),
      Layer.effect(Signer.Sender)(
        Effect.map(Signer.Sender, (inner) => Struct.omit(inner, ["capsFees"])),
      ),
    ).pipe(Layer.provide(signer));

  it.effect("is asked nothing, and what refuses says it", () => {
    const node = market();
    const { rows, Table } = table();
    const wallet = scripted({});
    return Effect.gen(function* () {
      const calls = [payment, payment];
      const refusals = yield* Effect.all([
        Effect.flip(Tx.send(calls)),
        Effect.flip(Tx.submit(calls)),
        Effect.flip(Tx.sendOnce(calls, { key: "invoice-7" })),
        Effect.flip(Signer.signTransaction(payment)),
      ]);
      for (const error of refusals) {
        assert(error._tag === "TxUnsupported");
        assert.strictEqual(error.reason._tag, "Signing");
        assert.include(error.message, "`maxGasPrice`");
      }
      assert.deepStrictEqual(wallet.asked, { capabilities: [], submits: [] });
      assert.strictEqual(rows.size, 0);
    }).pipe(Tx.maxGasPrice(15n * gwei), wallet.provide, Effect.provide(Table), node.provide);
  });

  it.effect("a wallet is not even asked for its accounts to sign under a maximum", () => {
    const wallet = MockProvider.make([]);
    return Effect.gen(function* () {
      for (const limit of [Tx.maxGasPrice(gwei), Tx.maxFee(gwei)]) {
        const error = yield* Effect.flip(Signer.signTransaction(payment).pipe(limit));
        assert.deepStrictEqual(wallet.requests, []);
        assert(error._tag === "TxUnsupported");
        assert.strictEqual(error.reason._tag, "Signing");
      }
    }).pipe(Effect.provide(Signer.wallet(wallet)), market().provide);
  });

  it.effect("a program cannot say it checked the signer itself", () => {
    const wallet = scripted({});
    const options = { maxFee: gwei, isChecked: true };
    return Effect.gen(function* () {
      const result = yield* Effect.exit(Tx.submit(payment, options));
      assert.deepStrictEqual(wallet.asked.submits, []);
      assert.strictEqual(result._tag, "Failure");
    }).pipe(wallet.provide, market().provide);
  });

  it.effect("the account that held the maximum is the one asked to send", () => {
    const { Table } = table();
    const refused = new Signer.Rejected({ message: "No" });
    return Effect.gen(function* () {
      for (const send of [
        Effect.asVoid(Tx.submit(payment)),
        Effect.asVoid(Tx.send(payment)),
        Effect.asVoid(Tx.sendOnce(payment, { key: "one" })),
      ]) {
        let first = true;
        const signer = scripted({
          accounts: Effect.sync(() => [first ? alice.address : bob.address]),
          capsFees: (account) =>
            Effect.sync(() => {
              first = false;
              return account === alice.address;
            }),
          submit: () => Effect.fail(refused),
        });
        yield* Effect.exit(send.pipe(Tx.maxFee(gwei), signer.provide));
        assert.deepStrictEqual(
          signer.asked.submits.map(({ from }) => from),
          [alice.address],
        );
      }
    }).pipe(Effect.provide(Table), market().provide);
  });

  it.effect("a wallet that gained the account of a key cannot pass over its maximum", () =>
    Effect.gen(function* () {
      let reads = 0;
      const wallet = MockProvider.make([
        {
          method: "eth_accounts",
          respond: () => Effect.sync(() => (++reads === 1 ? [] : [alice.address])),
        },
        { method: "eth_chainId", respond: () => Effect.succeed("0x7a69") },
        { method: "eth_sendTransaction", respond: () => Effect.succeed(`0x${"10".repeat(32)}`) },
      ]);
      const result = yield* Tx.submit(payment, { from: alice.address, maxFee: gwei }).pipe(
        Effect.provide(Signer.all([Signer.wallet(wallet), Alice])),
        Effect.result,
      );
      assert.notInclude(
        wallet.requests.map(({ method }) => method),
        "eth_sendTransaction",
      );
      assert(result._tag === "Failure" && result.failure._tag === "TxUnsupported");
      assert.strictEqual(result.failure.reason._tag, "Signing");
    }).pipe(market().provide),
  );

  it.effect("beside one that does: each account is asked for itself", () => {
    const node = market();
    const other = silent(TestSigner.layer({ accounts: [carol.address] }));
    return Effect.gen(function* () {
      const limit = 15n * gwei;
      yield* Tx.submit(payment, { maxGasPrice: limit, from: alice.address });
      assert.strictEqual(node.taken[0]!.cap, limit);
      const signed = yield* Signer.signTransaction(payment).pipe(Tx.maxGasPrice(limit));
      assert.strictEqual(parseTransaction(signed.raw).maxFeePerGas, limit);
      const error = yield* Effect.flip(
        Tx.submit(payment, { maxGasPrice: limit, from: carol.address }),
      );
      assert.strictEqual(error._tag, "TxUnsupported");
    }).pipe(Effect.provide(Signer.all([Alice, other])), node.provide);
  });

  it.effect("made of one that does, and that leaves `capsFees` out: told to say so", () => {
    const node = market();
    return Effect.gen(function* () {
      for (const name of ["maxGasPrice", "maxFee"] as const) {
        const error = yield* Effect.flip(Tx.submit(payment, { [name]: 15n * gwei }));
        assert.strictEqual(error._tag, "TxUnsupported");
        assert.strictEqual(
          error.message,
          `This signer works as a wallet does: it holds no \`${name}\`. Nothing was sent. Use a signer with a key. One of your own says with \`capsFees\` that it holds both maxima`,
        );
      }
      assert.deepStrictEqual(node.sent, []);
    }).pipe(Effect.provide(silent(Alice)), node.provide);
  });
});

describe("Tx.sendOnce with a limit on the fee", { concurrent: true }, () => {
  const once = (key: string, maxGasPrice: bigint) =>
    Effect.flatMap(
      Effect.forkChild(
        Effect.result(Tx.sendOnce(payment, { key, maxGasPrice, timeout: "1 minute" })),
      ),
      (sending) => Effect.andThen(TestClock.adjust("1 minute"), Fiber.join(sending)),
    );

  it.effect("the base fee is above it: the key is free, and pays once gas costs less", () => {
    const node = market();
    const { rows, Table } = table();
    return Effect.gen(function* () {
      const limit = 5n * gwei;
      const refused = yield* once("invoice-7", limit);
      assert(refused._tag === "Failure" && refused.failure._tag === "SignerError");
      assert.strictEqual(refused.failure.reason._tag, "GasPriceTooHigh");
      assert.deepStrictEqual([rows.size, node.sent.length], [0, 0]);
      node.state.base = gwei;
      yield* once("invoice-7", limit);
      assert.strictEqual(node.taken.length, 1);
      assert.strictEqual(rows.size, 1);
    }).pipe(Effect.provide([Alice, Table]), node.provide);
  });

  // with the same fees at the same nonce they would be one transaction, and one is never paid
  it.effect("two payments alike at one limit have other fees, both under it", () => {
    const limit = 12n * gwei;
    return Effect.gen(function* () {
      const fees = yield* Effect.forEach(["first", "second"], (key) => {
        const node = market();
        const { Table } = table();
        return Effect.gen(function* () {
          yield* once(key, limit);
          const [{ cap, tip, nonce }] = node.taken as ReadonlyArray<Ledger.Entry> as [Ledger.Entry];
          assert.strictEqual(nonce, 0);
          assert.isTrue(cap <= limit && cap > limit - 2n ** 24n && tip <= cap);
          const sent = { maxFeePerGas: cap, maxPriorityFeePerGas: tip };
          assert.strictEqual(Mark.read(sent), Mark.of(key));
          return sent;
        }).pipe(Effect.provide([Alice, Table]), node.provide);
      });
      assert.notDeepEqual(fees[0], fees[1]);
    });
  });

  it.effect("no room for what tells them apart: it fails, and is not sent without", () => {
    const node = market();
    const { rows, Table } = table();
    return Effect.gen(function* () {
      const refused = yield* once("invoice-7", 10n * gwei);
      assert(refused._tag === "Failure" && refused.failure._tag === "SignerError");
      const { reason } = refused.failure;
      assert(reason._tag === "GasPriceTooHigh");
      assert.isTrue(
        reason.gasPrice > 10n * gwei && reason.gasPrice < 10n * gwei + 2n ** 24n + 2n ** 16n,
      );
      assert.deepStrictEqual([rows.size, node.sent.length], [0, 0]);
      // what it says is enough
      yield* once("invoice-7", reason.gasPrice);
      assert.strictEqual(node.taken[0]!.cap, reason.gasPrice);
    }).pipe(Effect.provide([Alice, Table]), node.provide);
  });
});

/** A test of a program with a limit runs as the program does with a key. */
describe("TestSigner, under a limit", { concurrent: true }, () => {
  // as a key: it says that it asks nobody, and takes several calls in one go
  const One = TestSigner.layer({ accounts: [alice.address], unattended: true });
  const Whole = TestSigner.layer({ accounts: [alice.address], atomic: "supported" });
  const quantity = (wei: bigint) => `0x${wei.toString(16)}`;

  it.effect.each([
    ["the limit holds the cap", 15n * gwei, {}, [15n * gwei, gwei]],
    ["it is not reached", 100n * gwei, {}, [21n * gwei, gwei]],
    ["none: the node picks", undefined, {}, [undefined, undefined]],
    ["what is set stays", 15n * gwei, { maxFeePerGas: 12n * gwei }, [12n * gwei, gwei]],
  ] as const)("sends the fees that a key picks: %s", ([, limit, fields, [cap, tip]]) =>
    Effect.gen(function* () {
      for (const [Layer, calls] of [
        [One, [payment]],
        [Whole, [payment, payment]],
      ] as const) {
        const node = unlocked();
        yield* Tx.submit(calls, { fields, ...(limit && { maxGasPrice: limit }) }).pipe(
          Effect.provide(Layer),
          node.provide,
        );
        assert.lengthOf(node.sent, 1);
        const { maxFeePerGas, maxPriorityFeePerGas } = node.sent[0]!;
        assert.deepStrictEqual(
          [maxFeePerGas, maxPriorityFeePerGas],
          [cap && quantity(cap), tip && quantity(tip)],
        );
      }
    }),
  );

  it.effect("above it, nothing is sent: none of several calls either", () => {
    const node = unlocked();
    return Effect.gen(function* () {
      const own = [{}, { maxFeePerGas: 16n * gwei }];
      const refusals = [
        [yield* Effect.flip(Tx.submit(payment, { maxGasPrice: 5n * gwei })), 10n, 5n],
        [
          yield* Effect.flip(Tx.send([payment, payment], { fields: own, maxGasPrice: 15n * gwei })),
          16n,
          15n,
        ],
      ] as const;
      for (const [error, fee, limit] of refusals) tooHigh(error, fee * gwei, limit * gwei);
      assert.lengthOf(node.sent, 0);
    }).pipe(Effect.provide(One), node.provide);
  });
});

describe("what `GasPriceTooHigh` says", { concurrent: true }, () => {
  const said = (base: bigint, maxGasPrice: bigint, options: Partial<Tx.SendOnceOptions>) => {
    const node = market(0n);
    node.state.base = base;
    const { Table } = table();
    const { key, ...rest } = options;
    const sending =
      key === undefined ? Tx.send(payment, rest) : Tx.sendOnce(payment, { ...rest, key });
    return sending.pipe(
      Tx.maxGasPrice(maxGasPrice),
      Effect.flip,
      Effect.map(({ message }) => message),
      Effect.provide([Alice, Table]),
      node.provide,
    );
  };
  // its digits are 0.010425256 gwei: no limit below that ever has room for them
  const key = "invoice-7";

  it.effect.each([
    [
      "the base fee is above the limit: later may do",
      10n * gwei,
      5n * gwei,
      {},
      "A unit of gas takes 10 gwei, and `maxGasPrice` is 5 gwei: nothing was signed. Send it later, or raise it",
    ],
    [
      "the program gave the fee",
      gwei,
      5n * gwei,
      { fields: { maxFeePerGas: 6n * gwei } },
      "A unit of gas takes 6 gwei, and `maxGasPrice` is 5 gwei: nothing was signed. Lower the fee, or raise it",
    ],
    [
      "the digits of the key have no room, and later is no help",
      gwei / 1_000n,
      gwei / 100n,
      { key },
      "A payment under a key takes a `maxGasPrice` of 0.010425256 gwei or more now, and it is 0.01 gwei: nothing was signed. Raise it",
    ],
    [
      "nor is it with a base fee above a limit that never has that room",
      gwei / 50n,
      gwei / 100n,
      { key },
      "A payment under a key takes a `maxGasPrice` of 0.027202472 gwei or more now, and it is 0.01 gwei: nothing was signed. Raise it",
    ],
    [
      "a payment under a key, and the base fee alone is in the way",
      10n * gwei,
      5n * gwei,
      { key },
      "A unit of gas takes 10.009645992 gwei, and `maxGasPrice` is 5 gwei: nothing was signed. Send it later, or raise it",
    ],
    [
      "tiny amounts are in wei",
      999_999n,
      7n,
      {},
      "A unit of gas takes 999999 wei, and `maxGasPrice` is 7 wei: nothing was signed. Send it later, or raise it",
    ],
  ] as const)("%s", ([, base, limit, options, message]) =>
    Effect.map(said(base, limit, options), (text) => assert.strictEqual(text, message)),
  );
});

/** Bytes that were signed are those that leave: a limit changes nothing else of a send. */
it.effect("a limit that is not reached changes no byte of what is sent", () =>
  Effect.gen(function* () {
    const raws = yield* Effect.forEach([undefined, 100n * gwei], (limit) => {
      const node = market();
      const raws: Array<Hex.Hex> = [];
      const onSigned = ({ raw }: Signer.Signed) => Effect.sync(() => raws.push(raw));
      return Tx.submit(payment, { onSigned, ...(limit && { maxGasPrice: limit }) }).pipe(
        Effect.provide(Alice),
        node.provide,
        Effect.as(raws),
      );
    });
    assert.strictEqual(raws[0]!.length, 1);
    assert.deepStrictEqual(raws[0], raws[1]);
  }),
);
