/**
 * The error a node or wallet answers a call with: a JSON-RPC error object,
 * classified by what Ethereum knows about its code.
 */
import { Data, Predicate, Schema } from "effect";
import { codes } from "../internal/rpcCodes.ts";
import * as Hex from "../primitives/Hex.ts";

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
 *
 * `InsufficientFunds`, `BaseFeeTooLow`, `IntrinsicGasTooLow` and `NonceTooLow` are codes of
 * `eth_simulateV1`, and of a read you make yourself. **A send never fails with them.** What a
 * node refuses to send is a `Signer.Error`, with a `reason` of its own:
 *
 * ```ts
 * // compiles, and never runs
 * Tx.send(call).pipe(Effect.catchReason("RpcError", "InsufficientFunds", notEnough))
 * // runs
 * Tx.send(call).pipe(
 *   Effect.catchIf(
 *     (error) => error._tag === "SignerError" && error.reason === "InsufficientFunds",
 *     notEnough,
 *   ),
 * )
 * ```
 */
export type Reason =
  | { readonly _tag: "ExecutionReverted"; readonly data: Hex.Hex | undefined }
  | { readonly [Tag in Code]: { readonly _tag: Tag } }[Code]
  | { readonly _tag: "Unknown" };

/**
 * A JSON-RPC error. `code`, `message` and `data` are what the node sent;
 * `reason` is their classification, for `Effect.catchReason("RpcError", …)`.
 *
 * A transaction the node refused to take is not one of these: it is a `Signer.Error`, whose
 * `reason` says why (`"InsufficientFunds"`, `"FeeTooLow"`, …) and whose `cause` is this error.
 *
 * It is no Schema: `Err.schema(RpcError)` is its Schema, which writes `data` as the JSON the
 * node sent. `new` checks nothing, and never throws.
 */
export class RpcError extends Data.TaggedError("RpcError")<{
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
  readonly reason: Reason;
}> {}

/**
 * An `RpcError` as its Schema writes it: `data` as the JSON the node sent, and revert data the
 * node did not send as an absent key.
 */
export interface Encoded {
  readonly _tag: "RpcError";
  readonly code: number;
  readonly message: string;
  readonly data?: Schema.Json;
  readonly reason:
    | { readonly _tag: "ExecutionReverted"; readonly data?: string }
    | { readonly _tag: Exclude<Reason["_tag"], "ExecutionReverted"> };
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
