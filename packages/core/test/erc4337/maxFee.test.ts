/**
 * The most that an operation takes in fees. The bundler and the paymaster here answer what the test
 * says, and what they are asked and what the account signs is counted.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import * as Mark from "../../src/internal/mark.ts";
import {
  Bundler,
  EntryPoint,
  Paymaster,
  SmartAccount,
  type UserOperation as Operation,
  UserOperation,
} from "../../src/erc4337.ts";
import { type Address, Signer, Transport, Tx } from "../../src/index.ts";

const gwei = 10n ** 9n;
const me = `0x${"a1".repeat(20)}` as Address.Address;
const sponsor = `0x${"5a".repeat(20)}` as Address.Address;
const call = { to: `0x${"b0".repeat(20)}` as Address.Address, data: "0x", value: 1n } as const;
const hex = (value: bigint) => `0x${value.toString(16)}`;

const gas = { callGasLimit: 50_000n, verificationGasLimit: 100_000n, preVerificationGas: 50_000n };
const GAS = 200_000n;

interface World {
  readonly entryPoint?: EntryPoint.EntryPoint;
  readonly gas?: typeof gas;
  readonly stub?: Partial<Paymaster.Stub>;
  /** What the paymaster says as it signs. */
  readonly data?: Partial<Paymaster.Sponsorship>;
}

/** The base fee is 10 gwei, and the bundler suggests 30, with a tip of 1. */
const world = ({ entryPoint = EntryPoint.v07, gas: measured = gas, stub, data }: World = {}) => {
  const signed: Array<Operation.Unsigned> = [];
  const asked = { stub: [] as Array<Operation.Unsigned>, data: [] as Array<Operation.Unsigned> };
  const account: SmartAccount.SmartAccount = {
    address: me,
    entryPoint,
    encodeCalls: () => Effect.succeed("0x"),
    stubSignature: "0x",
    signUserOperation: ({ operation }) =>
      Effect.sync(() => {
        signed.push(operation);
        return "0x" as const;
      }),
    signMessage: () => Effect.succeed("0x"),
    signTypedData: () => Effect.succeed("0x"),
  };
  const transport = Transport.Transport.of({
    request: (method) =>
      Effect.succeed(
        method === "eth_getCode"
          ? "0x"
          : method === "eth_chainId"
            ? "0x1"
            : method === "eth_call"
              ? hex(0n).padEnd(66, "0")
              : method === "eth_getBlockByNumber"
                ? block
                : method === "eth_estimateUserOperationGas"
                  ? Object.fromEntries(
                      Object.entries(measured).map(([key, gas]) => [key, hex(gas)]),
                    )
                  : method === "eth_sendUserOperation"
                    ? `0x${"0f".repeat(32)}`
                    : "0x1",
      ),
  });
  const layer = Layer.mergeAll(
    Layer.succeed(Transport.Transport)(transport),
    Layer.succeed(Bundler.Bundler)({
      transport,
      chainId: 1,
      fees: Effect.succeed({ maxFeePerGas: 30n * gwei, maxPriorityFeePerGas: gwei }),
    }),
    Layer.succeed(Paymaster.Paymaster)({
      stub: ({ operation }) =>
        Effect.sync(() => {
          asked.stub.push(operation);
          return { paymaster: sponsor, paymasterData: "0x", ...stub } as Paymaster.Stub;
        }),
      data: ({ operation }) =>
        Effect.sync(() => {
          asked.data.push(operation);
          return { paymaster: sponsor, paymasterData: "0x01", ...data } as Paymaster.Sponsorship;
        }),
    }),
  );
  const own = SmartAccount.signer(Effect.succeed(account)).pipe(Layer.provide(layer));
  const sponsored = SmartAccount.sponsored(Effect.succeed(account)).pipe(Layer.provide(layer));
  return { account, signed, asked, layer, own, sponsored };
};

const zeros = (bytes: number) => `0x${"00".repeat(bytes)}`;
const block = {
  number: "0x1",
  hash: zeros(32),
  parentHash: zeros(32),
  sha3Uncles: zeros(32),
  miner: zeros(20),
  stateRoot: zeros(32),
  transactionsRoot: zeros(32),
  receiptsRoot: zeros(32),
  logsBloom: null,
  gasLimit: "0x1c9c380",
  gasUsed: "0x0",
  timestamp: "0x1",
  extraData: "0x",
  size: "0x0",
  uncles: [],
  baseFeePerGas: hex(10n * gwei),
  transactions: [],
};

/** What an operation can be charged for at the most, by the rule of each entry point. */
const mostOf = (operation: Operation.Unsigned, version = "0.7") =>
  (operation.callGasLimit +
    operation.verificationGasLimit * (version === "0.6" && operation.paymaster ? 3n : 1n) +
    operation.preVerificationGas +
    (operation.paymasterVerificationGasLimit ?? 0n) +
    (operation.paymasterPostOpGasLimit ?? 0n)) *
  operation.maxFeePerGas;

const tooHigh = (error: unknown, fee: bigint, maxFee: bigint) => {
  assert.instanceOf(error, Signer.Error);
  assert.deepStrictEqual(error.reason, { _tag: "FeeTooHigh", fee, maxFee });
};

describe("An operation of its account, under a `maxFee`", { concurrent: true }, () => {
  it.effect.each([
    ["it fits", GAS * 30n * gwei, {}, 30n * gwei, gwei],
    ["the cap of the bundler is lowered", GAS * 15n * gwei + 7n, {}, 15n * gwei, gwei],
    ["down to the base fee", GAS * 10n * gwei, {}, 10n * gwei, gwei],
    ["a cap of your own stays", GAS * 12n * gwei, { maxFeePerGas: 12n * gwei }, 12n * gwei, gwei],
    ["the gas of the calls is yours", 250_000n * 12n * gwei, { gas: 100_000n }, 12n * gwei, gwei],
  ] as const)("%s", ([, maxFee, fields, cap, tip]) => {
    const { own, layer, signed } = world();
    return Effect.gen(function* () {
      yield* Tx.submit(call, { maxFee, fields });
      const [operation] = signed;
      assert.deepStrictEqual(
        [operation!.maxFeePerGas, operation!.maxPriorityFeePerGas],
        [cap, tip],
      );
      assert.isTrue(mostOf(operation!) <= maxFee);
    }).pipe(Effect.provide([own, layer]));
  });

  it.effect.each([
    ["the base fee", {}, GAS * 10n * gwei],
    ["a cap of your own", { maxFeePerGas: 12n * gwei }, GAS * 12n * gwei],
    ["a tip of your own", { maxPriorityFeePerGas: 12n * gwei }, GAS * 12n * gwei],
  ] as const)("%s does not fit: the account signs nothing", ([, fields, fee]) => {
    const { own, layer, signed } = world();
    return Effect.gen(function* () {
      const error = yield* Effect.flip(Tx.submit(call, { maxFee: fee - 1n, fields }));
      tooHigh(error, fee, fee - 1n);
      assert.lengthOf(signed, 0);
    }).pipe(Effect.provide([own, layer]));
  });

  it.effect("a bundler that asks for a fortune in gas is refused", () => {
    const fortune = { ...gas, preVerificationGas: 10n ** 12n };
    const { own, sponsored, layer, signed, asked } = world({ gas: fortune });
    const maxFee = 10n ** 16n;
    return Effect.gen(function* () {
      for (const signer of [own, sponsored]) {
        const error = yield* Effect.flip(Tx.send(call, { maxFee })).pipe(Effect.provide(signer));
        tooHigh(error, (10n ** 12n + 150_000n) * 10n * gwei, maxFee);
      }
      assert.deepStrictEqual([signed.length, asked.data.length], [0, 0]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("the mark of a key stays in a cap that fits", () => {
    const { own, layer, signed } = world();
    return Effect.gen(function* () {
      const maxFee = GAS * 15n * gwei;
      yield* Tx.submit(call, { maxFee }).pipe(
        Effect.provideService(Mark.Marking, (fees, most) =>
          Mark.write(Mark.of("invoice-7"), fees, most),
        ),
      );
      assert.strictEqual(Mark.read(signed[0]!), Mark.of("invoice-7"));
      assert.isTrue(mostOf(signed[0]!) <= maxFee && signed[0]!.maxFeePerGas > 14n * gwei);
    }).pipe(Effect.provide([own, layer]));
  });
});

describe("An operation that somebody else pays for, under a `maxFee`", { concurrent: true }, () => {
  const limits = { paymasterVerificationGasLimit: 60_000n, paymasterPostOpGasLimit: 40_000n };

  it.effect("the gas of the paymaster counts, and it signs over the cap that fits", () => {
    const { sponsored, layer, signed, asked } = world({ stub: limits });
    return Effect.gen(function* () {
      const maxFee = 300_000n * 15n * gwei;
      yield* Tx.submit(call, { maxFee });
      assert.strictEqual(asked.data[0]!.maxFeePerGas, 15n * gwei);
      assert.strictEqual(signed[0]!.maxFeePerGas, 15n * gwei);
      assert.strictEqual(mostOf(signed[0]!), maxFee);
    }).pipe(Effect.provide([sponsored, layer]));
  });

  it.effect.each([
    ["one", { paymasterVerificationGasLimit: 160_000n }],
    ["the other", { paymasterPostOpGasLimit: 140_000n }],
  ] as const)("it raises %s of its limits as it signs: the account does not sign", ([, data]) => {
    const { sponsored, layer, signed, asked } = world({ stub: limits, data });
    return Effect.gen(function* () {
      const maxFee = 300_000n * 15n * gwei;
      const error = yield* Effect.flip(Tx.submit(call, { maxFee }));
      // its signature is over 15 gwei: that is not lowered any more
      tooHigh(error, 400_000n * 15n * gwei, maxFee);
      assert.deepStrictEqual([asked.data.length, signed.length], [1, 0]);
      yield* Tx.submit(call, { maxFee: 400_000n * 30n * gwei });
      assert.lengthOf(signed, 1);
    }).pipe(Effect.provide([sponsored, layer]));
  });

  it.effect("a stub that is final signed over the first cap: it fits, or is refused", () => {
    const { sponsored, layer, signed, asked } = world({ stub: { ...limits, isFinal: true } });
    return Effect.gen(function* () {
      const least = 300_000n * 30n * gwei;
      tooHigh(yield* Effect.flip(Tx.submit(call, { maxFee: least - 1n })), least, least - 1n);
      assert.lengthOf(signed, 0);
      yield* Tx.submit(call, { maxFee: least });
      assert.strictEqual(signed[0]!.maxFeePerGas, 30n * gwei);
      assert.lengthOf(asked.data, 0);
    }).pipe(Effect.provide([sponsored, layer]));
  });

  it.effect("what was set is too much by itself: the paymaster is not asked", () => {
    const { sponsored, layer, asked } = world();
    return Effect.gen(function* () {
      const fields = { gas: 10n ** 6n };
      const maxFee = 10n ** 6n * 9n * gwei;
      tooHigh(
        yield* Effect.flip(Tx.submit(call, { maxFee, fields })),
        10n ** 6n * 10n * gwei,
        maxFee,
      );
      assert.lengthOf(asked.stub, 0);
    }).pipe(Effect.provide([sponsored, layer]));
  });

  it.effect("with entry point 0.6, the limit of the checks may be charged three times", () => {
    const { sponsored, own, layer, signed } = world({ entryPoint: EntryPoint.v06 });
    return Effect.gen(function* () {
      const maxFee = 400_000n * 15n * gwei;
      yield* Tx.submit(call, { maxFee }).pipe(Effect.provide(sponsored));
      assert.strictEqual(signed[0]!.maxFeePerGas, 15n * gwei);
      yield* Tx.submit(call, { maxFee: maxFee / 2n }).pipe(Effect.provide(own));
      assert.strictEqual(signed[1]!.maxFeePerGas, 15n * gwei);
    }).pipe(Effect.provide(layer));
  });
});

describe("UserOperation.prepare, under the maxima", { concurrent: true }, () => {
  it.effect("gas taken from another operation carries neither its calls nor its fees", () => {
    const { account, layer } = world();
    return Effect.gen(function* () {
      const earlier = {
        ...gas,
        callData: "0xdead",
        maxFeePerGas: 90n * gwei,
        nonce: 31n,
        signature: "0x1234",
      };
      const next = yield* UserOperation.prepare(account, [call], { gas: earlier }).pipe(
        Tx.maxGasPrice(12n * gwei),
      );
      assert.notProperty(next, "signature");
      assert.strictEqual(next.maxFeePerGas, 12n * gwei);
      assert.strictEqual(next.callData, "0x");
      assert.strictEqual(next.nonce, 0n);
    }).pipe(Effect.provide(layer));
  });

  it.effect("minimum gas taken from another operation cannot raise its price", () => {
    const { account, layer } = world();
    return Effect.gen(function* () {
      const minimumGas = { ...gas, maxFeePerGas: 90n * gwei };
      const next = yield* UserOperation.prepare({ ...account, minimumGas }, [call], {
        maxGasPrice: 12n * gwei,
      });
      assert.strictEqual(next.maxFeePerGas, 12n * gwei);
    }).pipe(Effect.provide(layer));
  });

  it.effect("a paymaster of the program can give only its own fields", () => {
    const extra = { callData: "0xdead", maxFeePerGas: 90n * gwei, nonce: 31n, paymaster: sponsor };
    const { account, asked, layer } = world({ stub: extra, data: extra });
    return Effect.gen(function* () {
      const next = yield* UserOperation.prepareSponsored(account, [call], {
        maxGasPrice: 12n * gwei,
      });
      for (const operation of [asked.data[0]!, next]) {
        assert.strictEqual(operation.maxFeePerGas, 12n * gwei);
        assert.strictEqual(operation.callData, "0x");
        assert.strictEqual(operation.nonce, 0n);
      }
    }).pipe(Effect.provide(layer));
  });

  it.effect("an unused paymaster limit cannot make the fees of 0.6 look smaller", () => {
    const { account, layer } = world({ entryPoint: EntryPoint.v06 });
    return Effect.gen(function* () {
      const prepared = yield* UserOperation.prepareSponsored(account, [call], {
        gas: { ...gas, paymasterPostOpGasLimit: -200_000n },
        maxFee: 400_000n * 15n * gwei,
      });
      assert.strictEqual(prepared.maxFeePerGas, 15n * gwei);
    }).pipe(Effect.provide(layer));
  });

  it.effect("what deploys an account sets neither its calls nor its nonce", () => {
    const { account, layer } = world();
    return Effect.gen(function* () {
      const deployment = {
        factory: sponsor,
        factoryData: "0x" as const,
        nonce: 31n,
        callData: "0xdead",
      };
      const next = yield* UserOperation.prepare({ ...account, deployment }, [call]);
      assert.strictEqual(next.factory, sponsor);
      assert.strictEqual(next.nonce, 0n);
      assert.strictEqual(next.callData, "0x");
    }).pipe(Effect.provide(layer));
  });

  it.effect("holds what is in its options and what is piped around it", () => {
    const { account, layer } = world({
      stub: { paymasterVerificationGasLimit: 60_000n, paymasterPostOpGasLimit: 40_000n },
    });
    return Effect.gen(function* () {
      const maxFee = GAS * 15n * gwei;
      const { prepare, prepareSponsored } = UserOperation;
      const caps = yield* Effect.all([
        prepare(account, [call], { maxFee }),
        prepare(account, [call]).pipe(Tx.maxFee(maxFee)),
        prepare(account, [call], { maxGasPrice: 12n * gwei }).pipe(Tx.maxFee(maxFee)),
        prepare(account, [call], { maxFee }).pipe(Tx.maxGasPrice(12n * gwei)),
        prepare(account, [call]),
        prepareSponsored(account, [call], { maxFee: 300_000n * 11n * gwei }),
        prepare(account, [call], {
          fees: { maxFeePerGas: 14n * gwei, maxPriorityFeePerGas: 2n * gwei },
          maxFee,
        }),
      ]);
      assert.deepStrictEqual(
        caps.map(({ maxFeePerGas }) => maxFeePerGas / gwei),
        [15n, 15n, 12n, 12n, 30n, 11n, 14n],
      );
      const less = GAS * 10n * gwei - 1n;
      tooHigh(yield* Effect.flip(prepare(account, [call], { maxFee: less })), less + 1n, less);
      const own = { maxFeePerGas: 16n * gwei, maxPriorityFeePerGas: gwei };
      const dear = yield* Effect.flip(prepare(account, [call], { fees: own, maxFee }));
      tooHigh(dear, GAS * 16n * gwei, maxFee);
      const old = yield* Effect.flip(prepare(account, [call], { limit: gwei } as never));
      assert.isTrue(old._tag === "TxUnsupported" && old.reason._tag === "InvalidOption");
      const text = yield* Effect.flip(prepare(account, [call], { maxFee: "0.0004" } as never));
      assert.isTrue(text._tag === "TxUnsupported" && text.reason._tag === "InvalidOption");
    }).pipe(Effect.provide(layer));
  });
});
