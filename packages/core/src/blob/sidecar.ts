/**
 * The blobs of a transaction, with what proves them. They travel beside it, and are in no block:
 *
 * ```text
 * what is signed     0x03 ‖ rlp([…, maxFeePerBlobGas, versioned hashes])
 * what a node takes  0x03 ‖ rlp([that list, signed, 1, blobs, commitments, cell proofs])
 * ```
 *
 * The `1` is the form nodes take since Osaka: 128 proofs for each blob, one for each cell of it
 * (EIP-7594). The form before it had one proof for each blob (EIP-4844), and is not written.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { Effect, Result } from "effect";
import * as Bytes from "../crypto/bytes.ts";
import * as Rlp from "../crypto/Rlp.ts";
import { ask } from "../internal/ask.ts";
import { unserved } from "../internal/unserved.ts";
import type * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import { blobBaseFee } from "../rpc/namespaces/eth/fees.ts";
import type { Sender } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import { TxUnsupported } from "../tx/errors.ts";
import type * as Tx from "../tx/Tx.ts";
import { GAS, SIZE, unsized } from "./data.ts";
import { BlobError } from "./errors.ts";

/** The type of a transaction that carries blobs. */
export const ENVELOPE = 0x03;
/** The form of what travels beside it: with cell proofs. */
export const VERSION = 1;
/** The most blobs of one transaction (EIP-7594). */
export const MOST = 6;
/** The cells of a blob, each with its proof. */
export const CELLS = 128;
/** The bytes of a commitment, and of a proof: a point of BLS12-381. */
export const POINT = 48;

/** The name of a blob on chain, from its commitment: `0x01 ‖ sha256(commitment)[1:]`. */
export const versionedHash = (commitment: Uint8Array): Hash.Hash => {
  const hash = sha256(commitment);
  hash[0] = 1;
  return Hex.fromBytes(hash);
};

/** What a signer is asked to send, as far as a sidecar looks at it. */
type Request = Pick<Parameters<Sender["Service"]["submit"]>[0], "delegate" | "fields">;

/** Refused as it would be alone: a list that holds it is not sent one by one, up to it. */
const unsupported = (message: string) =>
  Result.fail(new TxUnsupported({ reason: { _tag: "Signing" }, message }));

/** What a unit of blob gas costs now, or `null` where the node does not say. */
const current = ask(blobBaseFee()).pipe(Effect.catchIf(unserved, () => Effect.succeed(null)));

/** How far above what a blob costs now its cap is. */
const ROOM = 2n;

/** What a unit of blob gas may cost, from what it costs now. */
const suggested = current.pipe(
  Effect.flatMap((fee) =>
    Effect.fromResult(
      // the least a chain with blobs asks is 1
      fee === null || fee === 0n
        ? unsupported(
            "The node gives no blob fee, as on a chain that takes no blobs. If its chain takes them, set maxFeePerBlobGas",
          )
        : // a full block raises it by a twelfth at most: the cap holds for eight of them in a row
          Result.succeed(ROOM * fee),
    ),
  ),
);

/** Where a list holds something else than `size` bytes of hex, or `undefined`. */
const wrong = (name: string, list: ReadonlyArray<unknown>, size: number): string | undefined => {
  const index = list.findIndex((hex) => !Hex.isHex(hex) || hex.length !== 2 + 2 * size);
  return index < 0 ? undefined : unsized(name, index, size);
};

/** Why no transaction carries this many blobs. */
export const countOf = (blobs: ReadonlyArray<unknown>): string | undefined =>
  blobs.length > 0 && blobs.length <= MOST
    ? undefined
    : `A transaction carries from 1 to ${MOST} blobs, and these are ${blobs.length}`;

/**
 * What travels beside a transaction that carries blobs: the blobs, a commitment to each, and the
 * 128 cell proofs of each. `Blob.sidecar` makes one. `new` takes the parts of one that was stored,
 * and checks nothing: they are checked before a transaction is signed with them.
 *
 * It holds the code that sends it too. A signer runs it, and a program that sends no blob ships
 * none of it.
 */
export class Sidecar {
  readonly blobs: ReadonlyArray<Hex.Hex>;
  /** One for each blob. */
  readonly commitments: ReadonlyArray<Hex.Hex>;
  /** 128 for each blob, in order. */
  readonly proofs: ReadonlyArray<Hex.Hex>;

  constructor({ blobs, commitments, proofs }: Pick<Sidecar, "blobs" | "commitments" | "proofs">) {
    this.blobs = blobs;
    this.commitments = commitments;
    this.proofs = proofs;
  }

  /** The names of the blobs on chain: what the transaction holds of them, and is signed. */
  get versionedHashes(): ReadonlyArray<Hash.Hash> {
    return this.commitments.map((commitment) =>
      versionedHash(Bytes.sized(commitment, POINT) ?? Uint8Array.of()),
    );
  }

  /**
   * Why no node takes it, whatever the transaction. Whether the proofs hold is for the node to say.
   */
  get problem(): string | undefined {
    const { blobs, commitments, proofs } = this;
    // one that was stored and is read again may be anything
    if (![blobs, commitments, proofs].every(Array.isArray)) {
      return "The sidecar is not whole: blobs, commitments and proofs are three lists";
    }
    if (commitments.length !== blobs.length || proofs.length !== CELLS * blobs.length) {
      return `The sidecar has ${commitments.length} commitments and ${proofs.length} proofs for ${blobs.length} blobs: it takes one commitment and ${CELLS} cell proofs for each`;
    }
    return (
      countOf(blobs) ??
      wrong("blobs", blobs, SIZE) ??
      wrong("commitments", commitments, POINT) ??
      wrong("proofs", proofs, POINT)
    );
  }

  /** Whether these are the names of its blobs, in order. */
  isOf(hashes: ReadonlyArray<Hash.Hash>): boolean {
    const own = this.versionedHashes;
    return (
      Array.isArray(hashes) &&
      own.length === hashes.length &&
      own.every((hash, at) => {
        const name = hashes[at];
        return typeof name === "string" && hash === name.toLowerCase();
      })
    );
  }

  /**
   * For a signer: the fields of the transaction that carries it, with the names of its blobs.
   * Nothing is signed yet, and no node is asked.
   */
  prepare(
    fields: Tx.Fields,
    { delegate, fields: given }: Request,
  ): Result.Result<Tx.Fields, TxUnsupported> {
    const { problem } = this;
    if (problem !== undefined) return unsupported(problem);
    const { authorizationList, blobVersionedHashes = this.versionedHashes } = fields;
    const { gasPrice, type = "eip4844" } = fields;
    const [first] = Array.isArray(given) ? given : [given];
    if (type !== "eip4844" || gasPrice !== undefined) {
      return unsupported(
        `A transaction that carries blobs is of the type eip4844, with maxFeePerGas and no gasPrice: leave out ${gasPrice === undefined ? "type" : "gasPrice"}`,
      );
    }
    if (!this.isOf(blobVersionedHashes)) {
      return unsupported(
        "blobVersionedHashes are not those of the sidecar: leave them out, or give the sidecar the transaction went out with",
      );
    }
    return authorizationList !== undefined || (delegate !== undefined && first?.sidecar === this)
      ? unsupported(
          "A transaction carries blobs (EIP-4844) or authorizations (EIP-7702), and not both: delegate first, in a transaction of its own",
        )
      : Result.succeed({ ...fields, blobVersionedHashes, sidecar: this });
  }

  /**
   * For a signer: the fees of the transaction that carries it, with what a blob may cost: twice
   * what it costs now when `set` does not say. `asks` is `false` when no node is to be asked, and
   * it is zero.
   *
   * ```text
   * RPC       eth_blobBaseFee
   * ```
   */
  priced<E, R>(
    fees: Effect.Effect<Tx.Fields, E, R>,
    { maxFeePerBlobGas: set }: Tx.Fields,
    asks: boolean,
  ): Effect.Effect<Tx.Fields, E | TxUnsupported | Transport.Error, R | Transport.Transport> {
    return Effect.zipWith(
      fees,
      set === undefined && asks ? suggested : Effect.succeed(set ?? 0n),
      (fees, maxFeePerBlobGas) => ({ ...fees, maxFeePerBlobGas }),
      { concurrent: true },
    );
  }

  /**
   * For an estimate: what the blobs cost, now and at most, under the cap {@link priced} gave. A cap
   * that was suggested says what a blob costs now. Beside one that `set` holds, the node is asked,
   * and one that does not say leaves the cap.
   *
   * ```text
   * RPC       eth_blobBaseFee, when `set` has a cap
   * ```
   */
  cost(
    { maxFeePerBlobGas: cap = 0n }: Tx.Fields,
    { maxFeePerBlobGas: set }: Tx.Fields,
  ): Effect.Effect<Pick<Tx.Cost, "fee" | "maxFee">, Transport.Error, Transport.Transport> {
    const gas = GAS * BigInt(this.blobs.length);
    const now = set === undefined ? Effect.succeed(cap / ROOM) : current;
    return Effect.map(now, (now) => ({
      fee: gas * (now === null || now > cap ? cap : now),
      maxFee: gas * cap,
    }));
  }

  /**
   * For a signer: a signed transaction with the blobs beside it, which is what a node takes. It
   * does not compare the names in the transaction with those of the blobs: `Blob.attach` does.
   */
  attach(signed: Uint8Array): Result.Result<Hex.Hex, BlobError> {
    const lists = [this.blobs, this.commitments, this.proofs].map((list) =>
      Result.all(list.map((hex) => Hex.toBytesResult(hex))),
    );
    return Result.all([Rlp.decode(signed.subarray(1)), ...lists]).pipe(
      Result.map(([body, ...parts]) =>
        Hex.fromBytes(
          Rlp.encode([body, Uint8Array.of(VERSION), ...parts], Uint8Array.of(ENVELOPE)),
        ),
      ),
      Result.mapError(
        ({ message }) => new BlobError({ reason: { _tag: "InvalidSidecar" }, message }),
      ),
    );
  }
}
