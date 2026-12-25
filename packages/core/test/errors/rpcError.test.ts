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

  // What each answered to a burst of requests, or documents. A socket has no HTTP status.
  it.each([
    ["Base", -32011, "request limit reached"],
    ["Base, over a second", -32007, "25/second request limit reached"],
    ["publicnode", -32005, "Rate limit exceeded. To obtain higher limits, please request a token"],
    ["blockreq", -32005, "Rate limit reached"],
    ["OnFinality", -32029, "Too Many Requests, Please apply an OnFinality API key"],
    ["BlockRazor", 429, "too many requests"],
    ["Infura", -32005, "project ID request rate exceeded"],
    ["Alchemy", 429, "Your app has exceeded its compute units per second capacity"],
  ])("reads that %s is over its rate", (_, code, message) => {
    assert.deepStrictEqual(reason(code, message), { _tag: "RateLimited" });
  });

  it("reads it from the HTTP status, whatever the code says, and keeps the status", () => {
    const error = RpcError.fromWire({ code: -32000, message: "slow down" }, { status: 429 });
    assert.deepStrictEqual(error.reason, { _tag: "RateLimited" });
    assert.deepStrictEqual(error.http, { status: 429 });
    assert.isFalse("http" in RpcError.fromWire({ code: -32000, message: "slow down" }));
  });

  it.each([
    ["Nethermind, for logs", -32005, "Too many logs requested. Max logs per response is 20000."],
    ["Besu, for a range", -32005, "Requested range exceeds maximum RPC range limit"],
    ["a range over the limit of a request", -32005, "eth_getLogs request limit is 1000 blocks"],
    [
      "a range, with a link",
      -32005,
      "block range too large, see https://node.test/docs/rate-limits",
    ],
    ["a range, in many words", -32005, "query exceeds max block range 5: too many requests"],
  ])("a limit on something else is not a rate: %s", (_, code, message) => {
    assert.deepStrictEqual(reason(code, message), { _tag: "LimitExceeded" });
  });

  it("an HTTP 429 that speaks of a range is not a rate either", () => {
    const wide = RpcError.fromWire(
      { code: -32000, message: "block range too large" },
      { status: 429 },
    );
    assert.strictEqual(wide.reason._tag, "InvalidInput");
  });

  it("a revert that speaks of a rate is a revert", () => {
    assert.strictEqual(reason(3, "execution reverted: rate limit")._tag, "ExecutionReverted");
    const relayed = "Error: VM Exception while processing: revert too many requests";
    assert.strictEqual(reason(-32603, relayed)._tag, "ExecutionReverted");
    assert.strictEqual(reason(-32099, relayed)._tag, "ExecutionReverted");
    const status = RpcError.fromWire({ code: 3, message: "execution reverted" }, { status: 429 });
    assert.strictEqual(status.reason._tag, "ExecutionReverted");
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

  // zkSync refuses a transaction with the code of a revert, no data, and a sentence of its own
  it("tells an account that cannot pay from a revert, under the code of one", () => {
    const unfunded =
      "failed to validate the transaction. reason: insufficient funds for gas + value";
    assert.deepStrictEqual(reason(3, unfunded), { _tag: "InsufficientFunds" });
    assert.deepStrictEqual(reason(3, unfunded, "0x"), { _tag: "InsufficientFunds" });
    // as a wallet relays it
    assert.deepStrictEqual(
      reason(-32603, "Internal JSON-RPC error.", { code: 3, message: unfunded }),
      {
        _tag: "InsufficientFunds",
      },
    );
    // what a contract said: it has data, the word, or a sentence of its own
    assert.strictEqual(reason(3, unfunded, data)._tag, "ExecutionReverted");
    assert.strictEqual(reason(3, `execution reverted: ${unfunded}`)._tag, "ExecutionReverted");
    assert.strictEqual(reason(3, "insufficient funds")._tag, "ExecutionReverted");
  });

  it("finds the word in a sentence, and not in the address of an app", () => {
    const rejected = "Request rejected for origin";
    assert.strictEqual(reason(-32603, `${rejected} https://revert.finance`)._tag, "InternalError");
    assert.strictEqual(
      reason(-32000, `${rejected} https://app.revert.finance`)._tag,
      "InvalidInput",
    );
    assert.strictEqual(
      reason(-32000, `Transaction reverted, asked by https://revert.finance`)._tag,
      "ExecutionReverted",
    );
    assert.strictEqual(reason(-32000, "Reverted")._tag, "ExecutionReverted");
  });

  it("does not take every server error for a revert", () => {
    assert.strictEqual(reason(-32000, "nonce too low")._tag, "InvalidInput");
    assert.strictEqual(reason(-32015, "VM execution error.", "out of gas")._tag, "ExecutionError");
    // a code that says what is wrong is believed before the words
    assert.strictEqual(
      reason(4001, "The user would not sign a revert")._tag,
      "UserRejectedRequest",
    );
  });

  it("keeps the message of an error that is an Error, as wallets reject with", () => {
    class ProviderRpcError extends Error {
      readonly code = 4001;
    }
    const error = RpcError.fromWire(new ProviderRpcError("User rejected the request."));
    assert.strictEqual(error.message, "User rejected the request.");
    assert.strictEqual(error.reason._tag, "UserRejectedRequest");
  });

  it("reads the error a wallet wrapped in an internal one", () => {
    // Rabby, for a chain it does not know
    const message = 'Unrecognized chain ID "0xb39df".';
    const originalError = { code: 4902, message };
    assert.strictEqual(reason(-32603, message, { originalError })._tag, "UnrecognizedChain");
    // where MetaMask's error package puts it since its version 6
    assert.strictEqual(reason(-32603, message, { cause: originalError })._tag, "UnrecognizedChain");
    // the code that holds it says what kind of answer it is: only an internal error is opened
    assert.strictEqual(reason(4001, "no", { originalError })._tag, "UserRejectedRequest");
    assert.strictEqual(reason(-32603, message, { originalError: {} })._tag, "InternalError");
  });

  it("reads an error that throws while it is read as an internal one", () => {
    const boom = () => {
      throw new Error("boom");
    };
    const throwing = (key: string) => Object.defineProperty({}, key, { get: boom });
    const wire = { code: -32603, message: "Internal error" };
    for (const error of [
      { ...wire, data: throwing("originalError") },
      { ...wire, data: throwing("code") },
      Object.defineProperty({ ...wire }, "data", { get: boom }),
      Object.defineProperty({ ...wire }, "code", { get: boom }),
    ]) {
      const read = RpcError.fromWire(error);
      assert.strictEqual(read.reason._tag, "InternalError");
      assert.strictEqual(
        read.message,
        "The request was refused with an error that throws when it is read",
      );
    }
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
