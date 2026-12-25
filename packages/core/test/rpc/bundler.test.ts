import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { formatUserOperationRequest } from "viem/account-abstraction";
import { Address, Eip1193 } from "../../src/index.ts";
import { BundlerRpc, type Method, PaymasterRpc, UserOperation } from "../../src/rpc.ts";
import { MockProvider } from "../../src/testing.ts";

const address = Schema.decodeSync(Address.schema);
const sender = address("0xd46e8dd67c5d32be8058bb8eb970870f07244567");
const paymaster = address("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const entryPoint = address("0x0000000071727De22E5E9d8BAf0edAc6f37da032");
const wire = Address.checksum;
/** The paymaster and its data in one, as entry point 0.6 takes them. */
const paymasterAndData = `0x${"a0".repeat(20)}ff` as const;
const hash = `0x${"9b".repeat(32)}` as const;
const word = `0x${"17".repeat(32)}` as const;

const common = {
  sender,
  nonce: 1n << 64n,
  callData: "0xdeadbeef",
  callGasLimit: 21_000n,
  verificationGasLimit: 100_000n,
  preVerificationGas: 50_000n,
  maxFeePerGas: 2_000_000_000n,
  maxPriorityFeePerGas: 1_000_000n,
  signature: "0x1234",
} as const;
const operation: UserOperation.UserOperation = {
  ...common,
  factory: "0x7702",
  factoryData: "0xabcd",
  paymaster,
  paymasterData: "0x99",
  paymasterVerificationGasLimit: 30_000n,
  paymasterPostOpGasLimit: 0n,
  eip7702Auth: { chainId: 1n, nonce: 0n, address: paymaster, yParity: 1, r: word, s: word },
};
const v06: UserOperation.V06 = { ...common, initCode: "0x", paymasterAndData: "0x" };

/** What `operation` is on the wire. */
const written = {
  sender: wire(sender),
  nonce: "0x10000000000000000",
  callData: "0xdeadbeef",
  callGasLimit: "0x5208",
  verificationGasLimit: "0x186a0",
  preVerificationGas: "0xc350",
  maxFeePerGas: "0x77359400",
  maxPriorityFeePerGas: "0xf4240",
  signature: "0x1234",
  // as an address, which is what some bundlers read
  factory: `0x7702${"00".repeat(18)}`,
  factoryData: "0xabcd",
  paymaster: wire(paymaster),
  paymasterData: "0x99",
  paymasterVerificationGasLimit: "0x7530",
  paymasterPostOpGasLimit: "0x0",
  eip7702Auth: {
    chainId: "0x1",
    nonce: "0x0",
    address: wire(paymaster),
    yParity: "0x1",
    r: word,
    s: word,
  },
};

const raw = (method: Method.Any, payload: unknown): MockProvider.Handler => ({
  method: method.method,
  respond: () => Effect.succeed(payload),
});
const against = (provider: MockProvider.MockProvider) => Effect.provide(Eip1193.layer(provider));

describe("BundlerRpc", () => {
  it.effect("writes an operation as viem does, the flag of a delegation apart", () => {
    const provider = MockProvider.make([
      raw(BundlerRpc.sendUserOperation, hash),
      raw(BundlerRpc.estimateUserOperationGas, {
        preVerificationGas: "0xc350",
        verificationGasLimit: "0x186a0",
        callGasLimit: "0x5208",
        paymasterVerificationGasLimit: null,
      }),
    ]);
    return Effect.gen(function* () {
      assert.strictEqual(yield* BundlerRpc.sendUserOperation(operation, entryPoint), hash);
      yield* BundlerRpc.sendUserOperation(v06, entryPoint);
      const gas = yield* BundlerRpc.estimateUserOperationGas(operation, entryPoint, {
        [sender]: { balance: 1n },
      });
      assert.deepStrictEqual(gas, {
        preVerificationGas: 50_000n,
        verificationGasLimit: 100_000n,
        callGasLimit: 21_000n,
      });

      const [first, second, third] = provider.requests as ReadonlyArray<{ params: Array<object> }>;
      assert.deepStrictEqual(first!.params, [written, wire(entryPoint)]);
      assert.deepStrictEqual(third!.params, [
        written,
        wire(entryPoint),
        { [wire(sender)]: { balance: "0x1" } },
      ]);

      const { eip7702Auth: _, ...expected } = formatUserOperationRequest({
        ...operation,
        factory: written.factory,
      } as never);
      const { eip7702Auth: __, ...sent } = first!.params[0] as Record<string, unknown>;
      const lower = (value: object) => JSON.parse(JSON.stringify(value).toLowerCase());
      assert.deepStrictEqual(lower(sent), lower(expected));
      assert.deepStrictEqual(
        lower(second!.params[0]!),
        lower(formatUserOperationRequest(v06 as never)),
      );
    }).pipe(against(provider));
  });

  it.effect("reads what became of an operation", () => {
    const log = {
      address: wire(sender),
      topics: [word],
      data: "0x",
      blockHash: hash,
      blockNumber: "0x10",
      transactionHash: word,
      transactionIndex: "0x0",
      logIndex: "0x3",
    };
    const receipt = {
      type: "0x2",
      status: "0x1",
      transactionHash: word,
      transactionIndex: "0x0",
      blockHash: hash,
      blockNumber: "0x10",
      from: wire(sender),
      to: wire(entryPoint),
      contractAddress: null,
      cumulativeGasUsed: "0x10",
      gasUsed: "0x10",
      logs: [log],
      logsBloom: `0x${"00".repeat(256)}`,
    };
    const answers = [
      null,
      {
        userOpHash: hash,
        entryPoint: wire(entryPoint),
        sender: wire(sender),
        nonce: "0x1",
        // a bundler writes no paymaster in one of three ways: this is the oddest
        paymaster: "0x",
        actualGasCost: "0x20",
        actualGasUsed: "0x10",
        success: false,
        reason: "0xdead",
        logs: [log],
        receipt,
      },
    ];
    const provider = MockProvider.make([
      {
        method: "eth_getUserOperationReceipt",
        respond: () => Effect.sync(() => answers.shift()),
      },
      raw(BundlerRpc.getUserOperationByHash, {
        userOperation: written,
        entryPoint: wire(entryPoint),
        blockNumber: null,
        blockHash: null,
        transactionHash: null,
      }),
      raw(BundlerRpc.supportedEntryPoints, [wire(entryPoint)]),
      raw(BundlerRpc.chainId, "0x2105"),
    ]);
    return Effect.gen(function* () {
      assert.isNull(yield* BundlerRpc.getUserOperationReceipt(hash));
      const found = yield* BundlerRpc.getUserOperationReceipt(hash);
      assert.deepInclude(found, { success: false, reason: "0xdead", actualGasCost: 32n });
      assert.notProperty(found, "paymaster");
      assert.strictEqual(found?.receipt.transactionHash, word);
      assert.strictEqual(found?.logs[0]?.logIndex, 3);

      const pending = yield* BundlerRpc.getUserOperationByHash(hash);
      assert.deepStrictEqual(pending?.userOperation, operation);
      assert.isNull(pending?.blockNumber);
      // the flag of a delegation, as other bundlers write it
      const short = yield* Schema.decodeUnknownEffect(UserOperation.schema)({
        ...written,
        factory: "0x7702",
      });
      assert.strictEqual(short.factory, "0x7702");
      assert.deepStrictEqual(yield* BundlerRpc.supportedEntryPoints(), [entryPoint]);
      assert.strictEqual(yield* BundlerRpc.chainId(), 8453);
    }).pipe(against(provider));
  });

  it.effect("reads where Alto has an operation", () => {
    const waiting = { status: "not_submitted", transactionHash: null } as const;
    const provider = MockProvider.make([raw(BundlerRpc.pimlicoStatus, waiting)]);
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* BundlerRpc.pimlicoStatus(hash), waiting);
    }).pipe(against(provider));
  });

  it.effect("reads the fees of Alto and of Rundler", () => {
    const price = { maxFeePerGas: "0x2", maxPriorityFeePerGas: "0x1" };
    const provider = MockProvider.make([
      raw(BundlerRpc.pimlicoGasPrice, { slow: price, standard: price, fast: price }),
      raw(BundlerRpc.rundlerGasPrice, {
        priorityFee: "0x1",
        baseFee: "0x1",
        blockNumber: "0x1",
        suggested: price,
      }),
    ]);
    const read = { maxFeePerGas: 2n, maxPriorityFeePerGas: 1n };
    return Effect.gen(function* () {
      assert.deepStrictEqual((yield* BundlerRpc.pimlicoGasPrice()).fast, read);
      assert.deepStrictEqual((yield* BundlerRpc.rundlerGasPrice()).suggested, read);
    }).pipe(against(provider));
  });
});

describe("PaymasterRpc", () => {
  it.effect("shows an operation nobody has signed, and reads who pays", () => {
    const { signature: _, ...unsigned } = operation;
    const { signature: __, ...sent } = written;
    const provider = MockProvider.make([
      raw(PaymasterRpc.getPaymasterStubData, {
        sponsor: { name: "Example" },
        paymaster: wire(paymaster),
        paymasterData: "0x00",
        paymasterPostOpGasLimit: "0x10",
        isFinal: false,
      }),
      raw(PaymasterRpc.getPaymasterData, { paymasterAndData }),
    ]);
    return Effect.gen(function* () {
      const context = { policy: "example" };
      assert.deepStrictEqual(
        yield* PaymasterRpc.getPaymasterStubData(unsigned, entryPoint, 8453, context),
        {
          sponsor: { name: "Example" },
          paymaster,
          paymasterData: "0x00",
          paymasterPostOpGasLimit: 16n,
          isFinal: false,
        },
      );
      assert.deepStrictEqual(
        yield* PaymasterRpc.getPaymasterData(unsigned, entryPoint, 8453, context),
        { paymasterAndData },
      );
      assert.deepStrictEqual(provider.requests, [
        {
          method: "pm_getPaymasterStubData",
          params: [sent, wire(entryPoint), "0x2105", context],
        },
        { method: "pm_getPaymasterData", params: [sent, wire(entryPoint), "0x2105", context] },
      ]);
    }).pipe(against(provider));
  });
});
