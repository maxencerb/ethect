/**
 * Data on Ethereum that a rollup can afford (EIP-4844). A blob holds 127 kB beside a
 * transaction: the chain keeps its name, nodes keep the blob for 18 days, and no contract reads it.
 *
 * - {@link fromBytes} and {@link toBytes} are the two ways between bytes and blobs.
 * - {@link sidecar} proves blobs, with the KZG library the program gives as {@link Kzg}. The
 *   result is sent as `fields: { sidecar }`, by a signer with a key.
 * - {@link ofTransaction} reads the blobs of a mined transaction back, from a {@link Source}.
 *
 * {@link attach} and {@link detach} are for the bytes of a transaction that is signed, or sent,
 * somewhere else.
 */
import { Effect, type Layer, Result, type Scope } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import { ask } from "../internal/ask.ts";
import { isOf } from "../internal/isOf.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import { getBlockByHash } from "../rpc/namespaces/eth/blocks.ts";
import { getTransactionByHash } from "../rpc/namespaces/eth/transactions.ts";
import type * as Transport from "../transport/Transport.ts";
import { beacon as beaconOf } from "./beacon.ts";
import { checked as checkedOf } from "./checked.ts";
import * as Data from "./data.ts";
import { BlobError } from "./errors.ts";
import * as Kzgs from "./kzg.ts";
import * as Network from "./network.ts";
import { type Kzg, type KzgLibrary, Source } from "./services.ts";
import { MOST, type Sidecar, versionedHash as nameOf } from "./sidecar.ts";

export { BlobError as Error } from "./errors.ts";
export { Kzg, type KzgLibrary, Source } from "./services.ts";
export { Sidecar } from "./sidecar.ts";

/** The gas of one blob. It has a price of its own, which `Eth.blobBaseFee` gives. */
export const gasPerBlob = Data.GAS;

/** The most blobs one transaction carries (EIP-7594). More of them take several transactions. */
export const maxPerTransaction = MOST;

/**
 * Bytes as blobs, as many as they take: one holds 126,976 bytes, less one that says where the
 * data ends. They are the blobs viem makes. Empty bytes are one blob.
 */
export const fromBytes = (bytes: Uint8Array): ReadonlyArray<Hex.Hex> => Data.fromBytes(bytes);

/** {@link toBytes} as a `Result`, for code that is not inside an `Effect`. */
export const toBytesResult = (
  blobs: ReadonlyArray<Hex.Hex>,
): Result.Result<Uint8Array, BlobError> => Data.toBytes(blobs);

/** The bytes {@link fromBytes} made these blobs of, all of them and in order. */
export const toBytes = (blobs: ReadonlyArray<Hex.Hex>): Effect.Effect<Uint8Array, BlobError> =>
  Effect.fromResult(toBytesResult(blobs));

/**
 * A KZG library as the service {@link Kzg}. `load` runs when the layer is built, and what it
 * acquired is released with the layer.
 */
export const kzg = <E, R>(
  load: Effect.Effect<KzgLibrary, E, R>,
): Layer.Layer<Kzg, E, Exclude<R, Scope.Scope>> => Kzgs.kzg(load);

/**
 * Blobs with what proves them, from 1 to 6: what `fields: { sidecar }` of a send takes.
 *
 * ```text
 * service   Kzg
 * ```
 */
export const sidecar = (blobs: ReadonlyArray<Hex.Hex>): Effect.Effect<Sidecar, BlobError, Kzg> =>
  Kzgs.sidecar(blobs);

/** The name of a blob on chain, from its commitment: `0x01 ‖ sha256(commitment)[1:]`. */
export const versionedHash = (commitment: Uint8Array): Hash.Hash => nameOf(commitment);

/** {@link attach} as a `Result`. */
export const attachResult = (raw: Hex.Hex, sidecar: Sidecar): Result.Result<Hex.Hex, BlobError> =>
  Network.attach(raw, sidecar);

/**
 * The bytes of a signed transaction with its blobs beside it, which is what a node takes. For one
 * signed somewhere else, with `Transaction.digest` and `Transaction.serialize`. `Tx.send` does it.
 */
export const attach = (raw: Hex.Hex, sidecar: Sidecar): Effect.Effect<Hex.Hex, BlobError> =>
  Effect.fromResult(attachResult(raw, sidecar));

/** {@link detach} as a `Result`. */
export const detachResult = (
  raw: Hex.Hex,
): Result.Result<{ readonly raw: Hex.Hex; readonly sidecar: Sidecar }, BlobError> =>
  Network.detach(raw);

/**
 * What {@link attach} joined: the signed transaction, which `Transaction.parse` reads, and its
 * blobs. The blobs are those the transaction names. Whether the proofs hold is not checked.
 */
export const detach = (
  raw: Hex.Hex,
): Effect.Effect<{ readonly raw: Hex.Hex; readonly sidecar: Sidecar }, BlobError> =>
  Effect.fromResult(detachResult(raw));

/**
 * The blobs a beacon node has. It has to keep whole blobs, and since Fusaka most nodes keep a
 * part of each. A `url` given as a `Redacted` is a secret: no failure holds it. Each request has
 * 30 seconds to be answered. The node is trusted for what is in the blobs: {@link checked}.
 *
 * ```text
 * service   HttpClient
 * HTTP      GET /eth/v1/beacon/genesis, GET /eth/v1/config/spec: together, once
 *           GET /eth/v1/beacon/blobs/{slot}?versioned_hashes={hash}: one for each blob
 * ```
 */
export const beacon = (url: Transport.Url): Layer.Layer<Source, never, HttpClient.HttpClient> =>
  beaconOf(url);

/**
 * A source whose blobs are compared with the names they were asked by: another blob is an
 * {@link Error} with the reason `InvalidBlob`. It computes the commitment of each blob, and no
 * proof.
 *
 * ```text
 * service   Kzg, and what the source needs
 * ```
 */
export const checked = <E, R>(source: Layer.Layer<Source, E, R>): Layer.Layer<Source, E, R | Kzg> =>
  checkedOf(source);

const absent = (message: string) => new BlobError({ reason: { _tag: "NotFound" }, message });

/**
 * The blobs of a mined transaction, in its order. What the source gives is believed:
 * {@link checked} compares it with the names on chain.
 *
 * ```text
 * service   Source, Transport
 * RPC       eth_getTransactionByHash, then eth_getBlockByHash, then what the source asks
 * ```
 */
export const ofTransaction: (
  hash: Hash.Hash,
) => Effect.Effect<
  ReadonlyArray<Hex.Hex>,
  BlobError | Transport.Error,
  Source | Transport.Transport
> = Effect.fnUntraced(function* (hash) {
  const source = yield* Source;
  const sent = yield* ask(getTransactionByHash(hash));
  if (sent === null || !isOf(hash, sent.hash))
    return yield* absent(`The node knows no transaction ${hash}`);
  if (!("blobVersionedHashes" in sent)) {
    return yield* absent(`The transaction ${hash} carries no blobs`);
  }
  const { blobVersionedHashes: hashes, blockHash } = sent;
  const block = blockHash == null ? null : yield* ask(getBlockByHash(blockHash, false));
  if (block === null) return yield* absent(`The transaction ${hash} is in no block yet`);
  return yield* source.blobs({ transaction: hash, blockTimestamp: block.timestamp, hashes });
});
