import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";
import { anvil, polygon } from "../../src/chains.ts";
import { asSignerError, isRefusal, read } from "../../src/erc4337/operation/refused.ts";
import { EntryPoint, UserOperation } from "../../src/erc4337.ts";
import { type Address, Err, RpcError, Signer } from "../../src/index.ts";

const sender = `0x${"a1".repeat(20)}` as Address.Address;
const paymaster = `0x${"ba".repeat(20)}` as Address.Address;

const operation: UserOperation.Unsigned = {
  sender,
  nonce: 3n,
  callData: "0x",
  callGasLimit: 100_000n,
  verificationGasLimit: 50_000n,
  preVerificationGas: 50_000n,
  maxFeePerGas: 1_234_567_890n,
  maxPriorityFeePerGas: 1n,
  paymaster,
  paymasterData: "0x",
};
const about = { operation, entryPoint: EntryPoint.v07, chainId: 31337, chain: anvil };

/** What Alto and Rundler write, each with the code it has for it. Read in their sources. */
const answers: ReadonlyArray<
  readonly [bundler: string, code: number, message: string, reason: UserOperation.Reason["_tag"]]
> = [
  [
    "Alto",
    -32500,
    "UserOperation reverted during simulation with reason: AA21 didn't pay prefund",
    "CannotPay",
  ],
  [
    "Alto",
    -32500,
    "AA25 invalid account nonce: User operation already present in mempool, bump the gas price by minimum 10%",
    "Nonce",
  ],
  [
    "Alto",
    -32500,
    "AA10 sender already constructed: A conflicting userOperation with initCode for this sender is already in the mempool",
    "Deployment",
  ],
  ["Alto", -32507, "Invalid UserOperation signature or paymaster signature", "Signature"],
  ["Alto", -32503, "expires too soon", "Expired"],
  ["Alto", -32602, "maxFeePerGas must be at least 1000 (current maxFeePerGas: 1)", "Fees"],
  ["Alto", -32602, "verificationGasLimit must be at least 10000", "Gas"],
  [
    "Alto",
    -32602,
    "User operation gas limits exceed the max gas per userOp: 40000000 > 20000000",
    "Gas",
  ],
  ["Alto", -32501, "AA33 reverted: 0x08c379a0", "Paymaster"],
  [
    "Rundler",
    -32000,
    "precheck failed: sender balance and deposit together is 0 but must be at least 340000000000000 to pay for this operation",
    "CannotPay",
  ],
  ["Rundler", -32000, "precheck failed: maxFeePerGas is 1 but must be at least 1000", "Fees"],
  // the same, when the fees may rise: the code is that of a throttled account
  [
    "Rundler",
    -32504,
    "precheck failed: maxPriorityFeePerGas is 1 but must be at least 1000",
    "Fees",
  ],
  ["Rundler", -32504, `account ${sender} throttled or banned`, "Rules"],
  [
    "Rundler",
    -32000,
    "precheck failed: preVerificationGas is 21000 but must be at least 48000",
    "Gas",
  ],
  [
    "Rundler",
    -32000,
    `precheck failed: sender ${sender} is not a contract and initCode is empty`,
    "Deployment",
  ],
  ["Rundler", -32602, "replacement underpriced", "Nonce"],
  ["Rundler", -32507, "Invalid account signature", "Signature"],
  [
    "Rundler",
    -32508,
    "Paymaster balance too low. Required balance: 2. Current balance 1",
    "Paymaster",
  ],
  ["Rundler", -32500, "validation reverted: AA23 reverted", "Validation"],
  ["Rundler", -32500, "validation simulation failed: something new", "Validation"],
  ["Rundler", -32502, "account uses banned opcode: SELFBALANCE", "Rules"],
  ["Rundler", -32000, "UO's maximum cost is 3 but must be at most 2", "Fees"],
  ["Rundler", -32000, "precheck failed: something new", "Other"],
];

describe("UserOperation.Refused", () => {
  for (const [bundler, code, message, reason] of answers) {
    it(`${bundler}: ${message}`, () => {
      const cause = RpcError.fromWire({ code, message });
      assert.isTrue(isRefusal(cause));
      const refusal = read(cause, about);
      assert.strictEqual(refusal.reason._tag, reason);
      assert.isTrue(refusal.message.endsWith(`(the bundler said: ${message})`));
      assert.strictEqual(refusal.code, /AA\d\d/.exec(message)?.[0]);
    });
  }

  it("reads AA10 where Rundler looks for the account itself, and names no code", () => {
    const message = `precheck failed: sender ${sender} is an existing contract, but initCode is nonempty`;
    const refusal = read(RpcError.fromWire({ code: -32000, message }), about);
    assert.deepStrictEqual([refusal.reason._tag, refusal.code], ["Deployment", "AA10"]);
    assert.include(refusal.message, `The account ${sender} is on Anvil already, or about to be`);
  });

  it("reads every code of the entry point", () => {
    const codes: { readonly [reason in UserOperation.Reason["_tag"]]?: ReadonlyArray<string> } = {
      Deployment: ["AA10", "AA13", "AA14", "AA15", "AA20"],
      CannotPay: ["AA21"],
      Expired: ["AA22", "AA27", "AA32", "AA37"],
      Validation: ["AA23"],
      Signature: ["AA24"],
      Nonce: ["AA25"],
      Gas: ["AA26", "AA36", "AA40", "AA41", "AA51", "AA94", "AA95"],
      Paymaster: ["AA30", "AA31", "AA33", "AA34", "AA35", "AA50"],
    };
    for (const [reason, all] of Object.entries(codes)) {
      for (const code of all) {
        const refusal = read(RpcError.fromWire({ code: -32500, message: `${code} no` }), about);
        assert.deepStrictEqual([refusal.reason._tag, refusal.code], [reason, code]);
      }
    }
  });

  it("repeats what a bundler says in the data", () => {
    const cause = RpcError.fromWire({
      code: -32602,
      message: "Invalid params",
      data: "missing field `sender`",
    });
    assert.strictEqual(
      read(cause, about).message,
      "The bundler refused the operation (the bundler said: Invalid params: missing field `sender`)",
    );
    const data = `${String.fromCharCode(27)}[2Jgone`;
    assert.include(
      read(RpcError.fromWire({ code: -32602, message: "Invalid params", data }), about).message,
      "Invalid params: <U+001B>[2Jgone",
    );
  });

  it("says what the account has and what it needs, in the currency of the chain", () => {
    const cause = RpcError.fromWire({ code: -32500, message: "AA21 didn't pay prefund" });
    const says = (chain: typeof about.chain | undefined, held?: bigint) =>
      read(cause, { ...about, chain }, held).message.split(" (the")[0];
    assert.deepStrictEqual(
      [
        says(anvil, 0n),
        says(polygon, 246_913_577_999_999n),
        says(undefined, 10n),
        says(anvil, 12n * 10n ** 18n),
        says(anvil),
      ],
      [
        `The account ${sender} has 0 ETH on Anvil, and this operation needs up to 0.000247 ETH`,
        // rounded down, where the need is rounded up
        `The account ${sender} has 0.000246 POL on Polygon, and this operation needs up to 0.000247 POL`,
        `The account ${sender} has 0.00000000000000001 ETH on chain 31337, and this operation needs up to 0.000247 ETH`,
        `The account ${sender} has 12 ETH on Anvil, and this operation needs up to 0.000247 ETH`,
        `The account ${sender} cannot pay for this operation on Anvil, which needs up to 0.000247 ETH`,
      ],
    );
  });

  it("has what the account reverted with, where each bundler puts it", () => {
    const data = "0x08c379a0" as const;
    const of = (wire: unknown) =>
      read(RpcError.fromWire({ code: -32500, message: "AA23 reverted", data: wire }), about).data;
    assert.deepStrictEqual(
      [of(data), of({ reason: "AA23 reverted", innerReason: null, revertData: data }), of("0x")],
      [data, data, undefined],
    );
  });

  it("is not what a bundler that is broken, busy or without the method says", () => {
    const codes = [-32601, -32603, -32005, 4200];
    assert.deepStrictEqual(
      codes.map((code) => isRefusal(RpcError.fromWire({ code, message: "no" }))),
      codes.map(() => false),
    );
  });

  it.effect("is behind the failure of a signer, until it is written as JSON", () =>
    Effect.gen(function* () {
      const cause = RpcError.fromWire({ code: -32500, message: "AA21 didn't pay prefund" });
      const refusal = read(cause, about, 0n);
      const error = asSignerError(refusal);
      assert.isTrue(error instanceof Signer.Error);
      assert.deepStrictEqual(
        [error._tag, error.message, UserOperation.reasonOf(error)],
        ["SignerError", refusal.message, Option.some(refusal)],
      );
      const codec = Schema.toCodecJson(Err.schema(Signer.Error));
      const back = yield* Schema.decodeUnknownEffect(codec)(
        yield* Schema.encodeEffect(codec)(error),
      );
      assert.strictEqual(back.message, refusal.message);
      assert.deepStrictEqual(UserOperation.reasonOf(back), Option.none());
      assert.deepStrictEqual(
        UserOperation.reasonOf(new Signer.Error({ reason: { _tag: "Unknown" }, message: "no" })),
        Option.none(),
      );
    }),
  );
});
