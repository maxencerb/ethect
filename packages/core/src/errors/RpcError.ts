/**
 * The error a node or wallet answers a call with: a JSON-RPC error object,
 * classified by what Ethereum knows about its code.
 */
import { Data, type Duration, Predicate, Schema } from "effect";
import { plainly } from "../internal/quoted.ts";
import { REVERT } from "../internal/revertWord.ts";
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
 * - `RateLimited`: the node takes fewer requests in a given time than it was sent. It did not
 *   run this one.
 * - one tag per standard code (`UserRejectedRequest`, `MethodNotFound`, …).
 * - `Unknown`: a code no standard defines.
 *
 * `InsufficientFunds`, `BaseFeeTooLow` and `IntrinsicGasTooLow` are codes of `eth_simulateV1`,
 * and of a request you make yourself. The first is also what zkSync says with the code of a
 * revert. **A send never fails with them.** What a node refuses to
 * send is a `Signer.Error`, with a `reason` of its own:
 *
 * ```ts
 * // compiles, and never runs
 * Tx.send(call).pipe(Effect.catchReason("RpcError", "InsufficientFunds", notEnough))
 * // runs
 * Tx.send(call).pipe(Effect.catchReason("SignerError", "InsufficientFunds", notEnough))
 * ```
 */
export type Reason =
  | { readonly _tag: "ExecutionReverted"; readonly data: Hex.Hex | undefined }
  | { readonly _tag: "RateLimited" }
  | { readonly [Tag in Code]: { readonly _tag: Tag } }[Code]
  | { readonly _tag: "Unknown" };

/** The HTTP error status an answer came with, and how long the server asks to wait. */
export interface Http {
  readonly status: number;
  /** Its `Retry-After`, when it has one that can be read: a page reads it from few nodes. */
  readonly retryAfter?: Duration.Duration;
}

/**
 * A JSON-RPC error. `code`, `message` and `data` are what the node sent;
 * `reason` is their classification, for `Effect.catchReason("RpcError", …)`. `http` is there
 * when the answer came with an HTTP error status. A character of the message that a terminal obeys
 * is written as its code, `<U+001B>`: a contract writes a part of what a node says of its revert.
 *
 * A transaction the node refused is a `Signer.Error` when its words are known: its `reason` says
 * why (`InsufficientFunds`, `FeeTooLow`, …) and its `cause` is this error.
 *
 * It is no Schema: `Err.schema(RpcError)` is its Schema, which writes `data` as the JSON the
 * node sent. `new` checks nothing, and never throws.
 */
export class RpcError extends Data.TaggedError("RpcError")<{
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
  readonly reason: Reason;
  readonly http?: Http;
}> {}

/**
 * An `RpcError` as its Schema writes it: `data` as the JSON the node sent, and revert data the
 * node did not send as an absent key. `retryAfter` is in milliseconds.
 */
export interface Encoded {
  readonly _tag: "RpcError";
  readonly code: number;
  readonly message: string;
  readonly data?: Schema.Json;
  readonly reason:
    | { readonly _tag: "ExecutionReverted"; readonly data?: string }
    | { readonly _tag: Exclude<Reason["_tag"], "ExecutionReverted"> };
  readonly http?: { readonly status: number; readonly retryAfter?: number };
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

// The codes under which a node says in words what happened: they mean nothing by themselves.
const saysInWords = (code: number): boolean =>
  code === -32000 || code === -32015 || code === codes.InternalError || !byCode.has(code);

// geth, anvil and reth answer a revert with code 3. Others say so in the
// message of a -32000, of a -32015 (Rootstock: "transaction reverted") or of
// a code of their own, or in the data of a -32015 (Nethermind, OpenEthereum). A bundler answers
// -32521 for the calls of an operation (ERC-7769).
const OPERATION_REVERTED = -32521;
const isRevert = ({ code, message, data }: Wire): boolean =>
  code === 3 ||
  code === OPERATION_REVERTED ||
  (saysInWords(code) && REVERT.test(message)) ||
  (code === -32015 && Predicate.isString(data) && data.startsWith(REVERTED));

// The revert data is `data` itself, with or without that prefix, or sits one
// level down as `data.data` (Hardhat, some hosted providers) or as
// `data.revertData` (the bundler Rundler).
const revertData = (data: unknown): Hex.Hex | undefined => {
  const value = Predicate.hasProperty(data, "data")
    ? data.data
    : Predicate.hasProperty(data, "revertData")
      ? data.revertData
      : data;
  if (!Predicate.isString(value)) return undefined;
  const hex = value.startsWith(REVERTED) ? value.slice(REVERTED.length) : value;
  return Hex.isHex(hex) ? hex : undefined;
};

// zkSync refuses the transaction of an account that cannot pay with the code of a revert, with no
// data and without the word: "insufficient funds" alone may be what a contract says.
const isUnfunded = ({ code, message, data }: Wire): boolean =>
  code === 3 &&
  /\binsufficient funds for gas\b/i.test(message) &&
  !REVERT.test(message) &&
  (revertData(data) ?? "0x") === "0x";

// A node says that it is over its rate by the HTTP status 429, by the code 429 (Alchemy, Infura,
// QuickNode, BlockRazor), or in words alone, under a code of its own or one that means something
// else: Base has -32011 and -32007, OnFinality -32029, and most -32005, which is any limit. The
// words are all there is on a socket. "request limit" alone is said of a range of blocks too,
// and what is about a range comes before it: it may link the page of the limits, and be a 429.
// Requests in a given time are a rate, whatever else is said.
const requestsPerTime = /\brequests (?:per|a) (?:second|minute|hour|day|month)\b|\brequests\/s/i;

const rateWords =
  /\brate.?limit|\brequest rate\b|\brequest limit (?:reached|exceeded)|\btoo many requests\b/i;

const rangeWords =
  /\b(?:block|query|requested) range\b|\branges over\b|\brange \d+ exceeds\b|_getlogs is limited\b/i;

const isRateLimit = ({ code, message, data }: Wire, http: Http | undefined): boolean =>
  requestsPerTime.test(message) ||
  // Tenderly says it in the data of its error
  (!rangeWords.test(Predicate.isString(data) ? `${message} ${data}` : message) &&
    (http?.status === 429 || code === 429 || rateWords.test(message)));

// The bundler Alto gives no data for the calls of an operation: its message ends with it, as
// "UserOperation reverted during simulation with reason: 0x…".
const reverted = ({ code, message, data }: Wire): Hex.Hex | undefined =>
  revertData(
    code === OPERATION_REVERTED && data === undefined ? /0x[0-9a-f]*$/i.exec(message)?.[0] : data,
  );

const classify = (error: Wire, http: Http | undefined): Reason =>
  isUnfunded(error)
    ? { _tag: "InsufficientFunds" }
    : isRevert(error)
      ? { _tag: "ExecutionReverted", data: reverted(error) }
      : isRateLimit(error, http)
        ? { _tag: "RateLimited" }
        : ({ _tag: byCode.get(error.code) ?? "Unknown" } as Reason);

/**
 * The error an internal error was made of. A wallet relays its node's error as the `data` of
 * one, and wallets built on MetaMask's error package (`@metamask/rpc-errors`, once
 * `eth-rpc-errors`) put an error of their own under `data.originalError`: Rabby answers a switch
 * to a chain it does not know this way. Since its version 6 the package says `data.cause`.
 */
const inner = ({ code, data }: Wire): Wire | undefined => {
  if (code !== codes.InternalError) return undefined;
  if (isWire(data)) return data;
  if (Predicate.hasProperty(data, "originalError") && isWire(data.originalError)) {
    return data.originalError;
  }
  return Predicate.hasProperty(data, "cause") && isWire(data.cause) ? data.cause : undefined;
};

/**
 * Classifies a JSON-RPC error object. An internal error that holds the error it was made of is
 * classified as that one, and only that far down.
 * `http` is the HTTP error status the object came with, if any.
 *
 * A wallet rejects with an object of its own, which may throw while it is read: that is an
 * internal error too.
 */
export const fromWire = (error: Wire, http?: Http): RpcError => {
  try {
    // by name: what a wallet rejects with is often an `Error`, whose message is not enumerable
    const { code, message, data } = error;
    return new RpcError({
      code,
      message: plainly(message),
      // no data is no key, as JSON has it
      ...(data === undefined ? {} : { data }),
      reason: classify(inner(error) ?? { code, message, data }, http),
      ...(http === undefined ? {} : { http }),
    });
  } catch {
    return new RpcError({
      code: codes.InternalError,
      message: "The request was refused with an error that throws when it is read",
      reason: { _tag: "InternalError" },
      ...(http === undefined ? {} : { http }),
    });
  }
};
