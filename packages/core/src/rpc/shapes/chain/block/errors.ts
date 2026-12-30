import { Data } from "effect";
import type * as Hash from "../../../../primitives/Hash.ts";

/**
 * The fields of a header do not give the hash it was checked against. Nothing in it is to be
 * trusted. Exported as `Block.Invalid`.
 */
export class BlockInvalid extends Data.TaggedError("BlockInvalid")<{
  /**
   * - `OtherHash`: the fields give `hash`. One of them was changed, it is another block, or its chain
   *   hashes a field that this version does not know
   * - `Missing`: `field` is not there, and the hash is of it too. The block is pending, or its chain
   *   has headers of its own
   * - `Malformed`: `field` holds what no header can
   */
  readonly reason:
    | { readonly _tag: "OtherHash"; readonly hash: Hash.Hash }
    | { readonly _tag: "Missing"; readonly field: string }
    | { readonly _tag: "Malformed"; readonly field: string };
  readonly message: string;
}> {}
