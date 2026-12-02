/**
 * The error a node or wallet answers a call with: a JSON-RPC error object,
 * classified by what Ethereum knows about its code.
 */
import { Option, Predicate, Schema, SchemaTransformation } from "effect";
import { OptionalJson } from "../internal/untyped.ts";
import * as Hex from "../primitives/Hex.ts";

/** What each known error code means, by the standard that defines it. */
const codes = {
  // JSON-RPC 2.0
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  // EIP-1474
  InvalidInput: -32000,
  ResourceNotFound: -32001,
  ResourceUnavailable: -32002,
  TransactionRejected: -32003,
  MethodNotSupported: -32004,
  LimitExceeded: -32005,
  JsonRpcVersionNotSupported: -32006,
  // execution-apis, for `eth_simulateV1`
  ExecutionError: -32015,
  ExecutionTimeout: -32016,
  NonceTooLow: -38010,
  NonceTooHigh: -38011,
  BaseFeeTooLow: -38012,
  IntrinsicGasTooLow: -38013,
  InsufficientFunds: -38014,
  BlockGasLimitExceeded: -38015,
  BlockNumberNotIncreasing: -38020,
  BlockTimestampNotIncreasing: -38021,
  MovePrecompileToSelf: -38022,
  SenderNotEoa: -38024,
  MaxInitCodeSizeExceeded: -38025,
  ClientLimitExceeded: -38026,
  // EIP-7966, for `eth_sendRawTransactionSync`: `data` is the transaction's
  // hash for the first two, and the nonce the node expected for the third
  TransactionNotMinedInTime: 4,
  TransactionNotReady: 5,
  NonceGap: 6,
  // EIP-1193
  UserRejectedRequest: 4001,
  Unauthorized: 4100,
  UnsupportedMethod: 4200,
  Disconnected: 4900,
  ChainDisconnected: 4901,
  // What wallets answer `wallet_switchEthereumChain` with for a chain they do
  // not have, after MetaMask: no EIP defines it.
  UnrecognizedChain: 4902,
  // EIP-4444
  PrunedHistoryUnavailable: 4444,
  // EIP-5792
  UnsupportedNonOptionalCapability: 5700,
  UnsupportedChainId: 5710,
  DuplicateId: 5720,
  UnknownBundleId: 5730,
  BundleTooLarge: 5740,
  AtomicReadyWalletRejectedUpgrade: 5750,
  AtomicityNotSupported: 5760,
} as const;

type Code = keyof typeof codes;

const byCode = new Map<number, Code>(
  Object.entries(codes).map(([tag, code]) => [code, tag as Code]),
);

/**
 * Why a call failed.
 *
 * - `ExecutionReverted`: the EVM reverted; `data` is the revert data when the
 *   node returned it, ready to be decoded against an ABI.
 * - one tag per standard code (`UserRejectedRequest`, `MethodNotFound`, …).
 * - `Unknown`: a code no standard defines.
 */
export type Reason =
  | { readonly _tag: "ExecutionReverted"; readonly data: Hex.Hex | undefined }
  | { readonly [Tag in Code]: { readonly _tag: Tag } }[Code]
  | { readonly _tag: "Unknown" };

/** A reason as it is written: revert data the node did not send is an absent key. */
type ReasonEncoded =
  | { readonly _tag: "ExecutionReverted"; readonly data?: string }
  | Exclude<Reason, { readonly _tag: "ExecutionReverted" }>;

const ReasonSchema = Schema.Union([
  Schema.TaggedStruct("ExecutionReverted", {
    data: Schema.optionalKey(Schema.toEncoded(Hex.schema)).pipe(
      Schema.decodeTo(
        Schema.UndefinedOr(Hex.schema),
        SchemaTransformation.transformOptional<string | undefined, string>({
          decode: (data) => Option.some(Option.getOrUndefined(data)),
          encode: Option.flatMap(Option.fromUndefinedOr),
        }),
      ),
    ),
  }),
  // One struct for every tag that carries nothing. Its type is one object with a union of tags,
  // not the union of one object per tag that `Reason` is: hence the cast.
  Schema.Struct({ _tag: Schema.Literals([...(Object.keys(codes) as Array<Code>), "Unknown"]) }),
]) as unknown as Schema.Codec<Reason, ReasonEncoded>;

/**
 * A JSON-RPC error. `code`, `message` and `data` are what the node sent;
 * `reason` is their classification, for `Effect.catchReason("RpcError", …)`.
 *
 * The class is its Schema. `data` is written as the JSON the node sent.
 */
export class RpcError extends Schema.TaggedError<RpcError>()("RpcError", {
  code: Schema.Number,
  message: Schema.String,
  data: OptionalJson,
  reason: ReasonSchema,
}) {
  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(
    fields: {
      readonly code: number;
      readonly message: string;
      readonly data?: unknown;
      readonly reason: Reason;
    },
    options?: Schema.MakeOptions,
  ) {
    super(fields, { ...options, disableChecks: true });
  }
}

/** The error object of a JSON-RPC response, or what an EIP-1193 provider rejects with. */
export const Wire = Schema.Struct({
  code: Schema.Number,
  message: Schema.String,
  data: Schema.optional(Schema.Unknown),
});
type Wire = typeof Wire.Type;

const isWire = Schema.is(Wire);

const REVERTED = "Reverted ";

// geth, anvil and reth answer a revert with code 3. Others say so in the
// message of a -32000 or of a -32015 (Rootstock: "transaction reverted"), or
// in the data of a -32015 (Nethermind, OpenEthereum).
const isRevert = ({ code, message, data }: Wire): boolean =>
  code === 3 ||
  ((code === -32000 || code === -32015) && /\breverted\b/i.test(message)) ||
  (code === -32015 && Predicate.isString(data) && data.startsWith(REVERTED));

// The revert data is `data` itself, with or without that prefix, or sits one
// level down as `data.data` (Hardhat, some hosted providers).
const revertData = (data: unknown): Hex.Hex | undefined => {
  const value = Predicate.hasProperty(data, "data") ? data.data : data;
  if (!Predicate.isString(value)) return undefined;
  const hex = value.startsWith(REVERTED) ? value.slice(REVERTED.length) : value;
  return Hex.isHex(hex) ? hex : undefined;
};

const classify = (error: Wire): Reason =>
  isRevert(error)
    ? { _tag: "ExecutionReverted", data: revertData(error.data) }
    : ({ _tag: byCode.get(error.code) ?? "Unknown" } as Reason);

/**
 * Classifies a JSON-RPC error object. A wallet relays its node's error as the
 * `data` of an internal error: that inner error, one level down, is the one
 * classified.
 */
export const fromWire = ({ code, message, data }: Wire): RpcError =>
  new RpcError({
    // read by name: what a wallet rejects with is often an `Error`, whose message is not enumerable
    code,
    message,
    // no data is no key, as JSON has it
    ...(data === undefined ? {} : { data }),
    reason: classify(code === codes.InternalError && isWire(data) ? data : { code, message, data }),
  });
