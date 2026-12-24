import { Data } from "effect";

/**
 * What a blob cannot be: made, read, or found. Exported as `Blob.Error`. It is no Schema:
 * `Err.schema(Blob.Error)` is its Schema.
 */
export class BlobError extends Data.TaggedError("BlobError")<{
  /**
   * - `InvalidBlob`: it is no blob, or not one `Blob.fromBytes` wrote
   * - `InvalidSidecar`: no blob, too many for one transaction, or parts that do not go together
   * - `InvalidBytes`: the bytes are not those of a transaction with its blobs
   * - `Kzg`: the KZG library failed, or gave what no node takes
   * - `NotFound`: the source does not have it, or not any more
   * - `Unreachable`: the source gave no answer that can be read
   */
  readonly reason:
    | { readonly _tag: "InvalidBlob" }
    | { readonly _tag: "InvalidSidecar" }
    | { readonly _tag: "InvalidBytes" }
    | { readonly _tag: "Kzg" }
    | { readonly _tag: "NotFound" }
    | { readonly _tag: "Unreachable" };
  readonly message: string;
}> {}
