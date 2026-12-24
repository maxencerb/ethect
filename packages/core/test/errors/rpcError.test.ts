import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { RpcError } from "../../src/index.ts";

const reason = (code: number, message = "", data?: unknown) =>
  RpcError.fromWire({ code, message, data }).reason;

describe("RpcError", () => {
  it.each([
    [-32700, "ParseError"],
    [-32600, "InvalidRequest"],
    [-32601, "MethodNotFound"],
    [-32602, "InvalidParams"],
    [-32603, "InternalError"],
    [-32000, "InvalidInput"],
    [-32001, "ResourceNotFound"],
    [-32002, "ResourceUnavailable"],
    [-32003, "TransactionRejected"],
    [-32004, "MethodNotSupported"],
    [-32005, "LimitExceeded"],
    [-32006, "JsonRpcVersionNotSupported"],
    [4001, "UserRejectedRequest"],
    [4100, "Unauthorized"],
    [4200, "UnsupportedMethod"],
    [4900, "Disconnected"],
    [4901, "ChainDisconnected"],
    [4902, "UnrecognizedChain"],
    [4444, "PrunedHistoryUnavailable"],
    [5700, "UnsupportedNonOptionalCapability"],
    [5710, "UnsupportedChainId"],
    [5720, "DuplicateId"],
    [5730, "UnknownBundleId"],
    [5740, "BundleTooLarge"],
    [5750, "AtomicReadyWalletRejectedUpgrade"],
    [5760, "AtomicityNotSupported"],
    // eth_simulateV1
    [-32015, "ExecutionError"],
    [-32016, "ExecutionTimeout"],
    [-38010, "NonceTooLow"],
    [-38011, "NonceTooHigh"],
    [-38012, "BaseFeeTooLow"],
    [-38013, "IntrinsicGasTooLow"],
    [-38014, "InsufficientFunds"],
    [-38015, "BlockGasLimitExceeded"],
    [-38020, "BlockNumberNotIncreasing"],
    [-38021, "BlockTimestampNotIncreasing"],
    [-38022, "MovePrecompileToSelf"],
    [-38024, "SenderNotEoa"],
    [-38025, "MaxInitCodeSizeExceeded"],
    [-38026, "ClientLimitExceeded"],
    // eth_sendRawTransactionSync
    [4, "TransactionNotMinedInTime"],
    [5, "TransactionNotReady"],
    [6, "NonceGap"],
    // the methods of a bundler
    [-32500, "EntryPointRejected"],
    [-32501, "PaymasterRejected"],
    [-32502, "ForbiddenOpcode"],
    [-32503, "OperationExpired"],
    [-32504, "Throttled"],
    [-32505, "StakeTooLow"],
    [-32506, "AggregatorNotSupported"],
    [-32507, "OperationSignatureInvalid"],
    [-32508, "PaymasterDepositTooLow"],
    [-39001, "Unknown"],
  ])("classifies code %i as %s", (code, tag) => {
    assert.strictEqual(reason(code)._tag, tag);
  });

  const data = "0x08c379a0";
  it.each([
    ["geth, anvil, reth", 3, "execution reverted", data],
    ["a revert reported as a server error", -32000, "execution reverted: nope", data],
    ["Nethermind, OpenEthereum", -32015, "VM execution error.", `Reverted ${data}`],
    ["Hardhat", 3, "execution reverted", { message: "reverted", data }],
    [
      "a wallet relaying its node",
      -32603,
      "Internal JSON-RPC error.",
      { code: 3, message: "execution reverted", data },
    ],
    ["the bundler Rundler", -32521, "execution reverted", { revertData: data }],
    [
      "the bundler Alto, at the end of its message",
      -32521,
      `UserOperation reverted during simulation with reason: ${data}`,
      undefined,
    ],
  ])("reads the revert data sent by %s", (_, code, message, payload) => {
    assert.deepStrictEqual(reason(code, message, payload), { _tag: "ExecutionReverted", data });
  });

  it("reports a revert without data", () => {
    assert.deepStrictEqual(reason(3, "execution reverted"), {
      _tag: "ExecutionReverted",
      data: undefined,
    });
  });

  it("does not take every server error for a revert", () => {
    assert.strictEqual(reason(-32000, "nonce too low")._tag, "InvalidInput");
    assert.strictEqual(reason(-32015, "VM execution error.", "out of gas")._tag, "ExecutionError");
  });

  it("keeps the message of an error that is an Error, as wallets reject with", () => {
    class ProviderRpcError extends Error {
      readonly code = 4001;
    }
    const error = RpcError.fromWire(new ProviderRpcError("User rejected the request."));
    assert.strictEqual(error.message, "User rejected the request.");
    assert.strictEqual(error.reason._tag, "UserRejectedRequest");
  });

  it("looks one level into a relayed error, however deep the data goes", () => {
    const cyclic: { code: number; message: string; data?: unknown } = {
      code: -32603,
      message: "Internal JSON-RPC error.",
    };
    cyclic.data = cyclic;
    assert.strictEqual(RpcError.fromWire(cyclic).reason._tag, "InternalError");
    const nested = {
      code: -32603,
      message: "outer",
      data: { code: -32603, message: "inner", data: { code: 3, message: "execution reverted" } },
    };
    assert.strictEqual(RpcError.fromWire(nested).reason._tag, "InternalError");
  });

  it.effect("keeps what the node sent, and is caught by reason", () =>
    Effect.gen(function* () {
      const error = RpcError.fromWire({ code: 4001, message: "User rejected the request." });
      assert.deepInclude(error, {
        _tag: "RpcError",
        code: 4001,
        message: "User rejected the request.",
      });
      const outcome = yield* Effect.fail(error).pipe(
        Effect.catchReason("RpcError", "UserRejectedRequest", () => Effect.succeed("rejected")),
      );
      assert.strictEqual(outcome, "rejected");
    }),
  );
});
