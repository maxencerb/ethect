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
 */
export type Reason =
  | { readonly _tag: "ExecutionReverted"; readonly data: Hex.Hex | undefined }
  | { readonly [Tag in Code]: { readonly _tag: Tag } }[Code]
  | { readonly _tag: "Unknown" };

/**
 * A JSON-RPC error. `code`, `message` and `data` are what the node sent;
 * `reason` is their classification, for `Effect.catchReason("RpcError", …)`.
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
 * The error an internal error was made of. A wallet relays its node's error as the `data` of
 * one, and wallets built on MetaMask's error package (`@metamask/rpc-errors`, once
 * `eth-rpc-errors`) put an error of their own under `data.originalError`: Rabby answers a switch
 * to a chain it does not know this way.
 */
const inner = ({ code, data }: Wire): Wire | undefined => {
  if (code !== codes.InternalError) return undefined;
  if (isWire(data)) return data;
  const original = Predicate.hasProperty(data, "originalError") ? data.originalError : undefined;
  return isWire(original) ? original : undefined;
};

/**
 * Classifies a JSON-RPC error object. An internal error that holds the error it was made of is
 * classified as that one, and only that far down.
 *
 * A wallet rejects with an object of its own, which may throw while it is read: that is an
 * internal error too.
 */
export const fromWire = (error: Wire): RpcError => {
  try {
    // by name: what a wallet rejects with is often an `Error`, whose message is not enumerable
    const { code, message, data } = error;
    return new RpcError({
      code,
      message,
      // no data is no key, as JSON has it
      ...(data === undefined ? {} : { data }),
      reason: classify(inner(error) ?? { code, message, data }),
    });
  } catch {
    return new RpcError({
      code: codes.InternalError,
      message: "The request was refused with an error that throws when it is read",
      reason: { _tag: "InternalError" },
    });
  }
};
