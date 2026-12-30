import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeFunctionData,
  parseAbi,
} from "viem";
import { encodeExecuteBatchesData, encodeExecuteData } from "viem/experimental/erc7821";
import * as Batch from "../../src/delegation/batch.ts";
import { Address, Delegation, Hex } from "../../src/index.ts";

const abi = parseAbi([
  "struct Call { address to; uint256 value; bytes data; }",
  "function executeBatch(Call[] calls)",
  "function execute(bytes32 mode, bytes data) payable",
  "struct BatchedCall { Call[] calls; bool revertOnFailure; }",
  "function execute(BatchedCall batchedCall) payable",
  "error ExecuteError(uint256 index, bytes data)",
  "error CallFailed(bytes reason)",
  "error Other(uint256 index)",
]);
const tuple = abi[0].inputs;

const Call = Schema.Struct({
  to: Hex.sized(20).check(Schema.makeFilter((to) => to !== Address.zero)),
  value: Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 2n ** 256n - 1n })),
  // bytes of any length, words whole and not
  data: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))),
});
const encoded = (calls: ReadonlyArray<typeof Call.Type>) =>
  calls.map(({ to, value, data }) => ({
    to: to as Address.Address,
    value,
    data: Hex.fromBytes(Uint8Array.from(data)),
  }));

/** What an ERC-7821 account is called with, written by viem. */
const execute = (calls: ReturnType<typeof encoded>) =>
  encodeFunctionData({
    abi,
    functionName: "execute",
    args: [`0x01${"00".repeat(31)}`, encodeAbiParameters(tuple, [calls])],
  });

describe("several calls as one", () => {
  it.prop("are written as viem writes them", [Schema.Array(Call)], ([given]) => {
    const calls = encoded(given);
    const batch = encodeFunctionData({ abi, functionName: "executeBatch", args: [calls] });
    assert.strictEqual(Effect.runSync(Delegation.simple7702.encode(calls)), batch);
    for (const { encode } of [
      Delegation.metaMask,
      Delegation.calibur,
      Delegation.erc7821(calls[0]?.to ?? Delegation.metaMask.address),
    ]) {
      assert.strictEqual(Effect.runSync(encode(calls)), execute(calls));
    }
    // and read back: the addresses of viem are in their EIP-55 form
    const [read] = decodeFunctionData({ abi, data: batch }).args as [typeof calls];
    assert.deepStrictEqual(
      read.map((call) => ({ ...call, to: call.to.toLowerCase() })),
      calls,
    );
  });
});

describe("a batch with bytes beside its calls", () => {
  const { encode, encodeBatches } = Delegation.erc7821(Delegation.metaMask.address);
  /** Bytes, or none: viem writes `0x` as bytes that are there. */
  const OpData = Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 })));
  const bytesOf = (opData: typeof OpData.Type) =>
    opData.length === 0 ? {} : { opData: Hex.fromBytes(Uint8Array.from(opData)) };

  it.prop("is written as viem writes it", [Schema.Array(Call), OpData], ([given, opData]) => {
    const calls = encoded(given);
    const beside = bytesOf(opData);
    assert.strictEqual(
      Effect.runSync(encode(calls, beside)),
      encodeExecuteData({ calls, ...beside }),
    );
  });

  it.prop(
    "and so are several",
    [Schema.Array(Schema.Struct({ calls: Schema.Array(Call), opData: OpData }))],
    ([given]) => {
      const batches = given.map(({ calls, opData }) => ({
        calls: encoded(calls),
        ...bytesOf(opData),
      }));
      assert.strictEqual(
        Effect.runSync(encodeBatches(batches)),
        encodeExecuteBatchesData({ batches }),
      );
    },
    { arbitrary: { runs: 40, size: 12 } },
  );

  const pay = { to: Delegation.metaMask.address, value: 1n, data: "0x" as Hex.Hex };

  it("no byte is none: ERC-7821 then has the calls alone", () => {
    const plain = Effect.runSync(encode([pay]));
    assert.strictEqual(Effect.runSync(encode([pay], { opData: "0x" })), plain);
    assert.strictEqual(Effect.runSync(encode([pay], {})), plain);
    assert.strictEqual(
      Effect.runSync(encodeBatches([{ calls: [pay], opData: "0x" }])),
      Effect.runSync(encodeBatches([{ calls: [pay] }])),
    );
  });

  it.each(["0x123", "1234", "0xzz", undefined, 7])(
    "%s is no opData, unless it is absent",
    (given) => {
      const opData = given as Hex.Hex;
      const alone = Effect.runSync(Effect.result(encode([pay], { opData })));
      if (given === undefined) return assert.strictEqual(alone._tag, "Success");
      assert(alone._tag === "Failure");
      assert.strictEqual(alone.failure.message, "opData is not whole bytes of hex");
      const batches = [{ calls: [pay] }, { calls: [pay], opData }];
      const error = Effect.runSync(Effect.flip(encodeBatches(batches)));
      assert.strictEqual(error.message, "batches[1].opData is not whole bytes of hex");
    },
  );

  it("a call that would not run as it is written is refused, by its batch", () => {
    const beside = { opData: "0x12" as Hex.Hex };
    const zero = { ...pay, to: Address.zero };
    const alone = Effect.runSync(Effect.flip(encode([pay, zero], beside)));
    assert.match(alone.message, /^calls\[1\] is to the zero address/);
    const batches = [
      { calls: [pay], ...beside },
      { calls: [pay, { ...pay, to: undefined }], ...beside },
    ];
    const error = Effect.runSync(Effect.flip(encodeBatches(batches)));
    assert.match(error.message, /^batches\[1\]\.calls\[1\] deploys a contract/);
  });
});

describe("a call that no account would run as it is written", () => {
  const pay = { to: Delegation.metaMask.address, value: 1n, data: "0x" as Hex.Hex };
  const known = [
    ["simple7702", Delegation.simple7702],
    ["metaMask", Delegation.metaMask],
    ["calibur", Delegation.calibur],
    ["erc7821", Delegation.erc7821(Delegation.metaMask.address)],
  ] as const;

  it.each(known)("a deployment is refused, and not written as a payment to zero: %s", (_, to) => {
    const deployment = { ...pay, to: undefined };
    const error = Effect.runSync(Effect.flip(to.encode([pay, deployment])));
    assert.strictEqual(error._tag, "AbiError");
    assert.match(error.message, /^calls\[1\] deploys a contract/);
  });

  it.each(known)("the zero address, where the contract reads it as the account: %s", (name, to) => {
    const written = Effect.runSync(Effect.result(to.encode([{ ...pay, to: Address.zero }, pay])));
    // Simple7702Account pays the zero address, as it is told to
    if (name === "simple7702") return assert.strictEqual(written._tag, "Success");
    assert(written._tag === "Failure");
    assert.match(written.failure.message, /^calls\[0\] is to the zero address/);
  });
});

describe("a call whose words would say something else", () => {
  const to = Delegation.metaMask.address;
  const pay = { to, value: 1n, data: "0x" as Hex.Hex };
  const known = [
    ["simple7702", Delegation.simple7702],
    ["erc7821", Delegation.erc7821(to)],
  ] as const;
  const wrong = [
    [{ value: 2n ** 256n + 1n }, /^calls\[1\] sends 1157\d+ wei, which is no uint256$/],
    [{ value: -1n }, /^calls\[1\] sends -1 wei, which is no uint256$/],
    [{ to: `${to}00` }, /^calls\[1\] is to a text of 44 characters, which is no address$/],
    [{ to: to.slice(0, -2) }, /^calls\[1\] is to 0x\w{38}, which is no address$/],
    [{ data: "0x123" }, /^calls\[1\] has data that is not whole bytes of hex$/],
    [{ data: "0xzz" }, /^calls\[1\] has data that is not whole bytes of hex$/],
  ] as const;

  it.each(known)("is refused, and never written as another amount: %s", (_, delegate) => {
    for (const [fields, message] of wrong) {
      const calls = [pay, { ...pay, ...fields } as typeof pay];
      const error = Effect.runSync(Effect.flip(delegate.encode(calls)));
      assert.strictEqual(error._tag, "AbiError");
      assert.match(error.message, message);
    }
    // the most there is
    Effect.runSync(delegate.encode([{ ...pay, value: 2n ** 256n - 1n }]));
  });
});

describe("what the account gives when a call reverts", () => {
  const to = Delegation.metaMask.address;
  const calls = [{ to, value: 0n, data: "0x" as Hex.Hex }];
  const batch = Effect.runSync(Delegation.simple7702.encode(calls));
  const erc7821 = Effect.runSync(Delegation.erc7821(to).encode(calls));
  const inner = "0xdeadbeef00" as Hex.Hex;
  const error = (index: bigint, error: Hex.Hex) =>
    encodeErrorResult({ abi, errorName: "ExecuteError", args: [index, error] });
  const failed = (reason: Hex.Hex) =>
    encodeErrorResult({ abi, errorName: "CallFailed", args: [reason] });

  it("Simple7702Account says which call it was, and holds its data", () => {
    assert.deepStrictEqual(Batch.opened(batch, error(3n, inner)), { call: 3, data: inner });
    assert.deepStrictEqual(Batch.opened(batch, error(0n, "0x")), { call: 0, data: "0x" });
    // opened once: a contract that is called may revert with an error of the same name
    const forged = error(7n, inner);
    assert.deepStrictEqual(Batch.opened(batch, error(1n, forged)), { call: 1, data: forged });
  });

  it("Calibur holds the data of the call, and does not say which it was", () => {
    assert.deepStrictEqual(Batch.opened(erc7821, failed(inner)), { data: inner });
    // called by the function of its own, as Rainbow does
    const own = encodeFunctionData({
      abi,
      functionName: "execute",
      args: [{ calls, revertOnFailure: true }],
    });
    assert.deepStrictEqual(Batch.opened(own, failed(inner)), { data: inner });
    assert.deepStrictEqual(Batch.opened(own, error(1n, inner)), { data: error(1n, inner) });
  });

  it("an account of ERC-7821 gives the data of the call as it is", () => {
    assert.deepStrictEqual(Batch.opened(erc7821, inner), { data: inner });
    // the same names from a contract that is called are its own errors, and stay so
    assert.deepStrictEqual(Batch.opened(erc7821, error(1n, inner)), { data: error(1n, inner) });
    assert.deepStrictEqual(Batch.opened(batch, failed(inner)), { data: failed(inner) });
  });

  it("a call that is no batch is not opened, whatever it reverts with", () => {
    for (const data of [error(1n, inner), failed(inner), inner, "0x" as Hex.Hex]) {
      assert.deepStrictEqual(Batch.opened("0x12345678", data), { data });
      assert.deepStrictEqual(Batch.opened("0x", data), { data });
    }
  });

  it("nor are bytes that are cut, or written as the compiler does not", () => {
    const whole = error(1n, inner);
    for (const data of [
      whole.slice(0, 10) as Hex.Hex,
      whole.slice(0, 74) as Hex.Hex,
      whole.slice(0, 10 + 64 * 3 + 4) as Hex.Hex,
      // an index no list has, an offset elsewhere, a length past the end
      error(2n ** 200n, inner),
      whole.replace("0040", "0060") as Hex.Hex,
      `0x5a154675${"0".repeat(64)}${"40".padStart(64, "0")}${"f".repeat(64)}` as Hex.Hex,
    ]) {
      assert.deepStrictEqual(Batch.opened(batch, data), { data });
    }
  });
});
