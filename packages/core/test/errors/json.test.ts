/**
 * The JSON of every error, byte for byte as the package wrote it while its errors were Schema
 * classes: each string below was written by that version, from the same error. An error class
 * is no Schema now; `Err.schema(C)` is its Schema, and it writes the same bytes, and reads them
 * back as an instance of the class.
 */
import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  Abi,
  AbiError,
  Address,
  Call,
  CodecError,
  Err,
  type Hex,
  Permit,
  Revert,
  RpcError,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { Receipt } from "../../src/rpc.ts";
import { SafeApp } from "../../src/safe.ts";

const BOB = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const TOKEN = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const hash = `0x${"ab".repeat(32)}` as const;
const other = `0x${"cd".repeat(32)}` as const;
const usdc = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const wire = {
  type: "0x2",
  status: "0x1",
  transactionHash: hash,
  transactionIndex: "0x0",
  blockHash: other,
  blockNumber: "0x10",
  from: BOB,
  to: TOKEN,
  cumulativeGasUsed: "0xb4a5",
  gasUsed: "0xb4a5",
  effectiveGasPrice: "0x3b9aca00",
  logs: [
    {
      address: TOKEN,
      topics: [other],
      data: "0x01",
      blockHash: other,
      blockNumber: "0x10",
      transactionHash: hash,
      transactionIndex: "0x0",
      logIndex: "0x0",
      removed: false,
    },
  ],
  logsBloom: "0x00",
};
const receipt = Schema.decodeUnknownSync(Receipt.schema)(wire);

class Exceeded extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}
class Paused extends Err.make("EnforcedPause", {}) {}
class Blocked extends Err.make("Blocked", {
  accounts: Abi.array(Abi.address),
  rule: Abi.struct({ owner: Abi.address, until: Abi.uint48 }),
  small: Abi.int24,
  raw: Abi.bytes,
  word: Abi.bytes32,
  ok: Abi.bool,
  note: Abi.string,
}) {}

const exceeded = new Exceeded({
  receiver: Address.makeUnsafe(BOB),
  assets: 10n ** 18n,
  max: 5n,
});
const limited = RpcError.fromWire({
  code: -32005,
  message: "Too many requests",
  data: { retryAfter: "0x3c" },
});
const reverted = RpcError.fromWire({ code: 3, message: "execution reverted", data: "0xdeadbeef" });
const unreadable = new CodecError.CodecError({
  method: "wallet_getCallsStatus",
  on: "result",
  value: { id: "0x01", n: 7n },
  cause: new Error("Missing key"),
});
const sent: Tx.Transactions = {
  _tag: "Transactions",
  hashes: [hash],
  nonces: [7],
  fields: [{ nonce: 7, gas: 21000n, maxFeePerGas: 2n * 10n ** 10n }],
  from: Address.makeUnsafe(BOB),
  chainId: 1,
};

/** Each error, and the Schema it is written with. */
const errors: ReadonlyArray<readonly [string, Schema.Codec<any, any>, object]> = [
  [
    "AbiError",
    Err.schema(AbiError.AbiError),
    new AbiError.AbiError({ message: "uint8 takes 0 to 255, got 256" }),
  ],
  [
    "Revert.Reason",
    Err.schema(Revert.Reason),
    new Revert.Reason({ message: "ERC20: insufficient balance" }),
  ],
  ["Revert.Panic", Err.schema(Revert.Panic), new Revert.Panic({ code: 0x11 })],
  [
    "Revert.Unknown",
    Err.schema(Revert.Unknown),
    new Revert.Unknown({ selector: "0xdeadbeef", data: "0xdeadbeef00" }),
  ],
  [
    "Signer.Rejected",
    Err.schema(Signer.Rejected),
    new Signer.Rejected({ message: "The user refused to sign" }),
  ],
  [
    "Signer.Error",
    Err.schema(Signer.Error),
    new Signer.Error({ reason: "Unauthorized", message: "No account" }),
  ],
  [
    "Signer.Error rpc cause",
    Err.schema(Signer.Error),
    new Signer.Error({
      reason: "UnknownChain",
      message: "chain 10",
      cause: RpcError.fromWire({ code: 4902, message: "Unrecognized chain ID" }),
    }),
  ],
  [
    "Signer.Error codec cause",
    Err.schema(Signer.Error),
    new Signer.Error({ reason: "Unknown", message: "unreadable", cause: unreadable }),
  ],
  ["custom", Err.schema(Exceeded), exceeded],
  ["custom empty", Err.schema(Paused), new Paused({})],
  [
    "custom deep",
    Err.schema(Blocked),
    new Blocked({
      accounts: [Address.makeUnsafe(BOB), Address.makeUnsafe(TOKEN)],
      rule: { owner: Address.makeUnsafe(TOKEN), until: 1_700_000_000 },
      small: -5,
      raw: "0xabcd" as Hex.Hex,
      word: hash,
      ok: true,
      note: 'a "quoted" note',
    }),
  ],
  [
    "Tx.Reverted listed",
    Tx.Reverted.schema([Err.schema(Exceeded), Err.schema(Paused)]),
    new Tx.Reverted({ reason: exceeded, call: 1, receipts: [receipt] }),
  ],
  [
    "Tx.Reverted unlisted",
    Err.schema(Tx.Reverted),
    new Tx.Reverted({ reason: exceeded, receipts: [] }),
  ],
  [
    "Tx.Reverted panic cause",
    Err.schema(Tx.Reverted),
    new Tx.Reverted({
      reason: new Revert.Panic({ code: 0x11 }),
      call: 0,
      receipts: [],
      cause: RpcError.fromWire({ code: -32015, message: "out of gas" }),
    }),
  ],
  [
    "Tx.Dropped",
    Err.schema(Tx.Dropped),
    new Tx.Dropped({
      reason: "replaced",
      transaction: hash,
      replacedBy: other,
      receipts: [receipt],
    }),
  ],
  [
    "Tx.Dropped empty",
    Err.schema(Tx.Dropped),
    new Tx.Dropped({ reason: "cancelled", receipts: [] }),
  ],
  [
    "Tx.Lost",
    Err.schema(Tx.Lost),
    new Tx.Lost({
      reason: "nonceTaken",
      transaction: hash,
      replacedBy: other,
      receipts: [],
      cause: RpcError.fromWire({ code: -32000, message: "missing trie node" }),
    }),
  ],
  [
    "Tx.Lost other calls",
    Err.schema(Tx.Lost),
    new Tx.Lost({
      reason: "nonceTaken",
      transaction: hash,
      replacedBy: other,
      sameCalls: false,
      receipts: [],
    }),
  ],
  [
    "Tx.Lost batch",
    Err.schema(Tx.Lost),
    new Tx.Lost({
      reason: "unknownBatch",
      receipts: [],
      cause: new Signer.Error({ reason: "UnknownBatch", message: "No such batch" }),
    }),
  ],
  [
    "Tx.Unsupported",
    Err.schema(Tx.Unsupported),
    new Tx.Unsupported({ reason: "atomic", message: "The wallet cannot run calls as one" }),
  ],
  [
    "Tx.Partial",
    Err.schema(Tx.Partial),
    new Tx.Partial({
      sent,
      receipts: [],
      failedAt: 1,
      cause: new Signer.Rejected({ message: "The user said no" }),
    }),
  ],
  [
    "Ens.Error",
    Err.schema(Ens.Error),
    new Ens.Error({ reason: "InvalidName", message: "A label is empty" }),
  ],
  [
    "Permit.Unsupported",
    Err.schema(Permit.Unsupported),
    new Permit.Unsupported({ reason: "none", token: usdc, message: "The token has no permit" }),
  ],
  [
    "Permit.DeadlineError",
    Err.schema(Permit.DeadlineError),
    new Permit.DeadlineError({ reason: "past", message: "The deadline is past" }),
  ],
  [
    "SafeApp.Error",
    Err.schema(SafeApp.Error),
    new SafeApp.Error({
      reason: "Refused",
      message: "Safe{Wallet} refused sendTransactions: Request failed",
      answer: "Request failed",
    }),
  ],
  [
    "Transport.UnknownChain",
    Err.schema(Transport.UnknownChain),
    new Transport.UnknownChain({ chainId: 10, message: "No transport was given for chain 10" }),
  ],
  ["RpcError limited", Err.schema(RpcError.RpcError), limited],
  ["RpcError revert", Err.schema(RpcError.RpcError), reverted],
  [
    "RpcError no data",
    Err.schema(RpcError.RpcError),
    RpcError.fromWire({ code: 3, message: "execution reverted" }),
  ],
  [
    "RpcError unknown",
    Err.schema(RpcError.RpcError),
    RpcError.fromWire({ code: 12345, message: "Something else" }),
  ],
  [
    "RpcError odd",
    Err.schema(RpcError.RpcError),
    new RpcError.RpcError({
      code: -32000,
      message: "Odd",
      data: { gas: 21000n, below: -16n, refusal: new RangeError("Too low"), nothing: undefined },
      reason: { _tag: "InvalidInput" },
    }),
  ],
  [
    "TransportError status",
    Err.schema(TransportError.TransportError),
    new TransportError.TransportError({
      reason: { _tag: "HttpStatus", status: 429, body: "Slow down" },
      message: "The node answered with HTTP status 429",
    }),
  ],
  [
    "TransportError malformed",
    Err.schema(TransportError.TransportError),
    new TransportError.TransportError({
      reason: { _tag: "MalformedResponse", body: [{ gas: 1n }] },
      message: "Malformed",
    }),
  ],
  [
    "TransportError cause",
    Err.schema(TransportError.TransportError),
    new TransportError.TransportError({
      reason: { _tag: "Unreachable" },
      message: "The HTTP request to <redacted> failed",
      cause: new TypeError("fetch failed"),
    }),
  ],
  ["CodecError", Err.schema(CodecError.CodecError), unreadable],
  [
    "CodecError undefined",
    Err.schema(CodecError.CodecError),
    new CodecError.CodecError({
      method: "eth_call",
      on: "params",
      value: undefined,
      cause: new Error("x"),
    }),
  ],
  ["Call.Error rpc", Call.Error, limited],
  ["Call.Error abi", Call.Error, new AbiError.AbiError({ message: "No" })],
  ["Call.Error panic", Call.Error, new Revert.Panic({ code: 1 })],
  ["Transport.Error", Transport.Error, reverted],
];

/**
 * What the package wrote for each error: with the plain encoding (`JSON.stringify` of what
 * `Schema.encodeUnknownSync` gives, a bigint written as `1n`), then with effect's JSON
 * encoding (`Schema.toCodecJson`), or "same" where the two are the same.
 */
const written: Readonly<Record<string, readonly [string, string]>> = {
  AbiError: ['{"_tag":"AbiError","message":"uint8 takes 0 to 255, got 256"}', "same"],
  "Revert.Reason": ['{"_tag":"RevertReason","message":"ERC20: insufficient balance"}', "same"],
  "Revert.Panic": ['{"_tag":"RevertPanic","code":17}', "same"],
  "Revert.Unknown": [
    '{"_tag":"RevertUnknown","selector":"0xdeadbeef","data":"0xdeadbeef00"}',
    "same",
  ],
  "Signer.Rejected": ['{"_tag":"SignerRejected","message":"The user refused to sign"}', "same"],
  "Signer.Error": ['{"_tag":"SignerError","reason":"Unauthorized","message":"No account"}', "same"],
  "Signer.Error rpc cause": [
    '{"_tag":"SignerError","reason":"UnknownChain","message":"chain 10","cause":{"_tag":"RpcError","code":4902,"message":"Unrecognized chain ID","reason":{"_tag":"UnrecognizedChain"}}}',
    "same",
  ],
  "Signer.Error codec cause": [
    '{"_tag":"SignerError","reason":"Unknown","message":"unreadable","cause":{"_tag":"CodecError","method":"wallet_getCallsStatus","on":"result","value":{"id":"0x01","n":"0x7"},"cause":{"name":"Error","message":"Missing key"}}}',
    "same",
  ],
  custom: [
    '{"_tag":"ERC4626ExceededMaxDeposit","receiver":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","assets":"1000000000000000000n","max":"5n"}',
    '{"_tag":"ERC4626ExceededMaxDeposit","receiver":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","assets":"1000000000000000000","max":"5"}',
  ],
  "custom empty": ['{"_tag":"EnforcedPause"}', "same"],
  "custom deep": [
    '{"_tag":"Blocked","accounts":["0x70997970C51812dc3A010C7d01b50e0d17dc79C8","0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"],"rule":{"owner":"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48","until":"1700000000n"},"small":"-5n","raw":"0xabcd","word":"0xabababababababababababababababababababababababababababababababab","ok":true,"note":"a \\"quoted\\" note"}',
    '{"_tag":"Blocked","accounts":["0x70997970C51812dc3A010C7d01b50e0d17dc79C8","0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"],"rule":{"owner":"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48","until":"1700000000"},"small":"-5","raw":"0xabcd","word":"0xabababababababababababababababababababababababababababababababab","ok":true,"note":"a \\"quoted\\" note"}',
  ],
  "Tx.Reverted listed": [
    '{"_tag":"TxReverted","reason":{"_tag":"ERC4626ExceededMaxDeposit","receiver":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","assets":"1000000000000000000n","max":"5n"},"call":1,"receipts":[{"type":"0x2","status":"0x1","transactionHash":"0xabababababababababababababababababababababababababababababababab","transactionIndex":"0x0","blockHash":"0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","blockNumber":"0x10","from":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","to":"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48","cumulativeGasUsed":"0xb4a5","gasUsed":"0xb4a5","effectiveGasPrice":"0x3b9aca00","logs":[{"address":"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48","topics":["0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd"],"data":"0x01","blockHash":"0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","blockNumber":"0x10","transactionHash":"0xabababababababababababababababababababababababababababababababab","transactionIndex":"0x0","logIndex":"0x0","removed":false}],"logsBloom":"0x00"}]}',
    '{"_tag":"TxReverted","reason":{"_tag":"ERC4626ExceededMaxDeposit","receiver":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","assets":"1000000000000000000","max":"5"},"call":1,"receipts":[{"type":"0x2","status":"0x1","transactionHash":"0xabababababababababababababababababababababababababababababababab","transactionIndex":"0x0","blockHash":"0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","blockNumber":"0x10","from":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","to":"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48","cumulativeGasUsed":"0xb4a5","gasUsed":"0xb4a5","effectiveGasPrice":"0x3b9aca00","logs":[{"address":"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48","topics":["0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd"],"data":"0x01","blockHash":"0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","blockNumber":"0x10","transactionHash":"0xabababababababababababababababababababababababababababababababab","transactionIndex":"0x0","logIndex":"0x0","removed":false}],"logsBloom":"0x00"}]}',
  ],
  "Tx.Reverted unlisted": [
    '{"_tag":"TxReverted","reason":{"_tag":"RevertUnknown","selector":"0x79012fb2","data":"0x79012fb200000000000000000000000070997970c51812dc3a010c7d01b50e0d17dc79c80000000000000000000000000000000000000000000000000de0b6b3a76400000000000000000000000000000000000000000000000000000000000000000005"},"receipts":[]}',
    "same",
  ],
  "Tx.Reverted panic cause": [
    '{"_tag":"TxReverted","reason":{"_tag":"RevertPanic","code":17},"call":0,"receipts":[],"cause":{"_tag":"RpcError","code":-32015,"message":"out of gas","reason":{"_tag":"ExecutionError"}}}',
    "same",
  ],
  "Tx.Dropped": [
    '{"_tag":"TxDropped","reason":"replaced","transaction":"0xabababababababababababababababababababababababababababababababab","replacedBy":"0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","receipts":[{"type":"0x2","status":"0x1","transactionHash":"0xabababababababababababababababababababababababababababababababab","transactionIndex":"0x0","blockHash":"0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","blockNumber":"0x10","from":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","to":"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48","cumulativeGasUsed":"0xb4a5","gasUsed":"0xb4a5","effectiveGasPrice":"0x3b9aca00","logs":[{"address":"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48","topics":["0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd"],"data":"0x01","blockHash":"0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","blockNumber":"0x10","transactionHash":"0xabababababababababababababababababababababababababababababababab","transactionIndex":"0x0","logIndex":"0x0","removed":false}],"logsBloom":"0x00"}]}',
    "same",
  ],
  "Tx.Dropped empty": ['{"_tag":"TxDropped","reason":"cancelled","receipts":[]}', "same"],
  "Tx.Lost": [
    '{"_tag":"TxLost","reason":"nonceTaken","transaction":"0xabababababababababababababababababababababababababababababababab","replacedBy":"0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","receipts":[],"cause":{"_tag":"RpcError","code":-32000,"message":"missing trie node","reason":{"_tag":"InvalidInput"}}}',
    "same",
  ],
  "Tx.Lost other calls": [
    '{"_tag":"TxLost","reason":"nonceTaken","transaction":"0xabababababababababababababababababababababababababababababababab","replacedBy":"0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","sameCalls":false,"receipts":[]}',
    "same",
  ],
  "Tx.Lost batch": [
    '{"_tag":"TxLost","reason":"unknownBatch","receipts":[],"cause":{"_tag":"SignerError","reason":"UnknownBatch","message":"No such batch"}}',
    "same",
  ],
  "Tx.Unsupported": [
    '{"_tag":"TxUnsupported","reason":"atomic","message":"The wallet cannot run calls as one"}',
    "same",
  ],
  "Tx.Partial": [
    '{"_tag":"TxPartial","sent":{"_tag":"Transactions","hashes":["0xabababababababababababababababababababababababababababababababab"],"nonces":[7],"fields":[{"nonce":7,"gas":"0x5208","maxFeePerGas":"0x4a817c800"}],"from":"0x70997970C51812dc3A010C7d01b50e0d17dc79C8","chainId":1},"receipts":[],"failedAt":1,"cause":{"_tag":"SignerRejected","message":"The user said no"}}',
    "same",
  ],
  "Ens.Error": ['{"_tag":"EnsError","reason":"InvalidName","message":"A label is empty"}', "same"],
  "Permit.Unsupported": [
    '{"_tag":"PermitUnsupported","reason":"none","token":"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48","message":"The token has no permit"}',
    "same",
  ],
  "Permit.DeadlineError": [
    '{"_tag":"PermitDeadlineError","reason":"past","message":"The deadline is past"}',
    "same",
  ],
  "SafeApp.Error": [
    '{"_tag":"SafeAppError","reason":"Refused","message":"Safe{Wallet} refused sendTransactions: Request failed","answer":"Request failed"}',
    "same",
  ],
  "Transport.UnknownChain": [
    '{"_tag":"TransportUnknownChain","chainId":10,"message":"No transport was given for chain 10"}',
    "same",
  ],
  "RpcError limited": [
    '{"_tag":"RpcError","code":-32005,"message":"Too many requests","data":{"retryAfter":"0x3c"},"reason":{"_tag":"RateLimited"}}',
    "same",
  ],
  "RpcError revert": [
    '{"_tag":"RpcError","code":3,"message":"execution reverted","data":"0xdeadbeef","reason":{"_tag":"ExecutionReverted","data":"0xdeadbeef"}}',
    "same",
  ],
  "RpcError no data": [
    '{"_tag":"RpcError","code":3,"message":"execution reverted","reason":{"_tag":"ExecutionReverted"}}',
    "same",
  ],
  "RpcError unknown": [
    '{"_tag":"RpcError","code":12345,"message":"Something else","reason":{"_tag":"Unknown"}}',
    "same",
  ],
  "RpcError odd": [
    '{"_tag":"RpcError","code":-32000,"message":"Odd","data":{"gas":"0x5208","below":"-0x10","refusal":{"name":"RangeError","message":"Too low"}},"reason":{"_tag":"InvalidInput"}}',
    "same",
  ],
  "TransportError status": [
    '{"_tag":"TransportError","reason":{"_tag":"HttpStatus","status":429,"body":"Slow down"},"message":"The node answered with HTTP status 429"}',
    "same",
  ],
  "TransportError malformed": [
    '{"_tag":"TransportError","reason":{"_tag":"MalformedResponse","body":[{"gas":"0x1"}]},"message":"Malformed"}',
    "same",
  ],
  "TransportError cause": [
    '{"_tag":"TransportError","reason":{"_tag":"Unreachable"},"message":"The HTTP request to <redacted> failed"}',
    "same",
  ],
  CodecError: [
    '{"_tag":"CodecError","method":"wallet_getCallsStatus","on":"result","value":{"id":"0x01","n":"0x7"},"cause":{"name":"Error","message":"Missing key"}}',
    "same",
  ],
  "CodecError undefined": [
    '{"_tag":"CodecError","method":"eth_call","on":"params","value":null,"cause":{"name":"Error","message":"x"}}',
    "same",
  ],
  "Call.Error rpc": [
    '{"_tag":"RpcError","code":-32005,"message":"Too many requests","data":{"retryAfter":"0x3c"},"reason":{"_tag":"RateLimited"}}',
    "same",
  ],
  "Call.Error abi": ['{"_tag":"AbiError","message":"No"}', "same"],
  "Call.Error panic": ['{"_tag":"RevertPanic","code":1}', "same"],
  "Transport.Error": [
    '{"_tag":"RpcError","code":3,"message":"execution reverted","data":"0xdeadbeef","reason":{"_tag":"ExecutionReverted","data":"0xdeadbeef"}}',
    "same",
  ],
};

/** JSON of a value with bigints in it: a bigint is written as `1n`. */
const textOf = (value: unknown) =>
  JSON.stringify(value, (_, held) => (typeof held === "bigint" ? `${held}n` : held));

describe("the JSON of every error is what the package wrote before", () => {
  it.each(errors)("%s, with the plain encoding", (name, schema, error) => {
    assert.strictEqual(textOf(Schema.encodeUnknownSync(schema)(error)), written[name]![0]);
  });

  it.each(errors)("%s, with effect's JSON encoding", (name, schema, error) => {
    const [plain, json] = written[name]!;
    const text = JSON.stringify(Schema.encodeUnknownSync(Schema.toCodecJson(schema))(error));
    assert.strictEqual(text, json === "same" ? plain : json);
  });

  it.each(errors)("%s is read back from it as an instance of its class", (name, schema, error) => {
    const [plain, json] = written[name]!;
    const back = Schema.decodeUnknownSync(Schema.toCodecJson(schema))(
      JSON.parse(json === "same" ? plain : json),
    );
    assert.instanceOf(back, error.constructor as new (...args: Array<any>) => unknown);
  });

  it("every case is written down", () => {
    assert.sameMembers(
      Object.keys(written),
      errors.map(([name]) => name),
    );
  });
});
