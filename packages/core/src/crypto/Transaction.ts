/**
 * Transactions as bytes: written, read back, and whose they are.
 *
 * - `serialize` and `parse` are the two ways between a transaction and its bytes.
 * - `digest` is what its account signs, and `hash` what the transaction is known by.
 * - `sender` is the account that signed the bytes.
 *
 * It is arithmetic: no node and no service. Every type of Ethereum is there, from the legacy
 * one to EIP-7702. To send a transaction, see `Tx`.
 */
import { Effect, Result } from "effect";
import type * as Call from "../call/Call.ts";
import { quoted } from "../internal/quoted.ts";
import type * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import type * as Authorization from "../rpc/shapes/chain/Authorization.ts";
import type * as Tx from "../tx/Tx.ts";
import * as Bytes from "./bytes.ts";
import { SignatureError, TransactionError } from "./errors.ts";
import * as Secp256k1 from "./Secp256k1.ts";
import * as Signature from "./Signature.ts";
import * as Encode from "./transaction/encode.ts";
import * as Parse from "./transaction/parse.ts";

export { TransactionError as Error } from "./errors.ts";

/**
 * A transaction before it is signed: a call, the chain it is for, and the
 * fields that carry it. Which fields it has to have depends on its type, so it
 * is checked when the transaction is serialised: one that is missing, or that
 * its type has no place for, is a failure that names it.
 */
export interface Unsigned extends Call.Encoded, Tx.Fields {
  /** `undefined` only in a legacy transaction older than EIP-155: signed for every chain. */
  readonly chainId: number | undefined;
  /** What makes it a transaction of type `eip7702`: the accounts that take code, each signed. */
  readonly authorizationList?: Authorization.List | undefined;
  /** What makes it a transaction of type `eip4844`: the names of its blobs. */
  readonly blobVersionedHashes?: ReadonlyArray<Hash.Hash> | undefined;
  readonly maxFeePerBlobGas?: bigint | undefined;
}

/** What bytes hold: a transaction, with its `type` named, and its signature. */
export interface Parsed {
  readonly transaction: Unsigned;
  /** `undefined` when the bytes are those of a transaction that is not signed. */
  readonly signature: Signature.Signature | undefined;
}

/** {@link serialize} as a `Result`, for code that is not inside an `Effect`. */
export const serializeResult = (
  transaction: Unsigned,
  signature?: Signature.Signature,
): Result.Result<Hex.Hex, TransactionError> =>
  Result.map(Encode.encode(transaction, signature), Hex.fromBytes);

/**
 * The bytes of a transaction. With its signature they are what a node takes. Without one they
 * are what is hashed to be signed.
 */
export const serialize = (
  transaction: Unsigned,
  signature?: Signature.Signature,
): Effect.Effect<Hex.Hex, TransactionError> =>
  Effect.fromResult(serializeResult(transaction, signature));

const unreadable = (message: string) =>
  Result.fail(new TransactionError({ reason: "InvalidBytes", message }));

/** {@link parse} as a `Result`. */
export const parseResult = (raw: Hex.Hex): Result.Result<Parsed, TransactionError> => {
  const bytes = Bytes.whole(raw);
  return bytes === undefined
    ? unreadable(`Expected 0x-prefixed hex with two digits for each byte, got ${quoted(raw)}`)
    : Parse.parse(bytes);
};

/**
 * Reads the bytes of a transaction, signed or not. {@link serialize} gives the same bytes back.
 * Bytes a node would refuse for how they are written are refused here too.
 */
export const parse = (raw: Hex.Hex): Effect.Effect<Parsed, TransactionError> =>
  Effect.fromResult(parseResult(raw));

/** {@link digest} as a `Result`. */
export const digestResult = (transaction: Unsigned): Result.Result<Hash.Hash, TransactionError> =>
  Encode.digest(transaction);

/** The 32 bytes the account of a transaction signs. */
export const digest = (transaction: Unsigned): Effect.Effect<Hash.Hash, TransactionError> =>
  Effect.fromResult(digestResult(transaction));

/** {@link hash} as a `Result`. */
export const hashResult = (
  transaction: Unsigned,
  signature: Signature.Signature,
): Result.Result<Hash.Hash, TransactionError> =>
  Result.map(Encode.encode(transaction, signature), Hash.keccak256);

/** The hash a signed transaction is known by, on chain and in a mempool. */
export const hash = (
  transaction: Unsigned,
  signature: Signature.Signature,
): Effect.Effect<Hash.Hash, TransactionError> =>
  Effect.fromResult(hashResult(transaction, signature));

/** {@link sender} as a `Result`. */
export const senderResult = (
  raw: Hex.Hex,
): Result.Result<Address.Address, TransactionError | SignatureError> =>
  Result.gen(function* () {
    const { transaction, signature } = yield* parseResult(raw);
    if (signature === undefined) {
      return yield* unreadable("The transaction is not signed: it has no sender");
    }
    // EIP-2: a chain takes the lower of the two `s` a signature can have. Homestead brought it,
    // before chain ids: a legacy transaction without one may be from a block older than that.
    if (transaction.chainId !== undefined && signature.s > Secp256k1.order / 2n) {
      return yield* Result.fail(
        new SignatureError({
          message:
            "The s of the signature is in the upper half of the order of the curve: a chain takes the lower one",
        }),
      );
    }
    return yield* Signature.recoverResult(yield* digestResult(transaction), signature);
  });

/**
 * The account that signed the bytes of a transaction: the one it is from.
 *
 * It fails on a signature no chain takes: one whose `s` is in the upper half of the order of the
 * curve (EIP-2). A legacy transaction without a chain id is let through, since a block from
 * before that rule may hold one.
 */
export const sender = (
  raw: Hex.Hex,
): Effect.Effect<Address.Address, TransactionError | SignatureError> =>
  Effect.fromResult(senderResult(raw));
