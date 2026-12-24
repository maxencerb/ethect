import { Context, type Effect } from "effect";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import type { BlobError } from "./errors.ts";

/** What `Blob.kzg` takes of a library. What throws is a `Blob.Error` with the reason `"Kzg"`. */
export interface KzgLibrary {
  /** The commitment to a blob, 48 bytes. */
  readonly commitment: (blob: Uint8Array) => Uint8Array;
  /** The proofs of the 128 cells of a blob, 48 bytes each, and not the one proof of the blob. */
  readonly proofs: (blob: Uint8Array) => ReadonlyArray<Uint8Array>;
}

/**
 * The arithmetic of blobs: KZG commitments and proofs over BLS12-381. ethect ships none, since it
 * takes a setup of hundreds of kilobytes: `Blob.kzg` makes the service of a library the program
 * chooses.
 */
export class Kzg extends Context.Service<
  Kzg,
  {
    /** The commitment to a blob, 48 bytes. */
    readonly commitment: (blob: Uint8Array) => Effect.Effect<Uint8Array, BlobError>;
    /** The proofs of the 128 cells of a blob, 48 bytes each. */
    readonly proofs: (blob: Uint8Array) => Effect.Effect<ReadonlyArray<Uint8Array>, BlobError>;
  }
>()("@ethect/core/Blob/Kzg") {}

/**
 * Where the blobs of mined transactions are: an execution node does not keep them. `Blob.beacon`
 * asks a beacon node. An archive is another layer.
 */
export class Source extends Context.Service<
  Source,
  {
    /** The blob of each of `hashes`, in their order. */
    readonly blobs: (wanted: {
      readonly transaction: Hash.Hash;
      /** When the block of the transaction was made: a beacon node finds its slot from it. */
      readonly blockTimestamp: bigint;
      readonly hashes: ReadonlyArray<Hash.Hash>;
    }) => Effect.Effect<ReadonlyArray<Hex.Hex>, BlobError>;
  }
>()("@ethect/core/Blob/Source") {}
