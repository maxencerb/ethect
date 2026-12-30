import { Data } from "effect";
import type { Head } from "./Block.ts";

/** There is no block to give for a time. Exported as `Block.NotFound`. */
export class BlockNotFound extends Data.TaggedError("BlockNotFound")<{
  /**
   * - `BeforeFirst`: the chain had not started. `first` is its first block
   * - `NotYet`: a later block could still be the last one at that time. `latest` is the latest one
   * - `Unavailable`: the node dropped its old blocks. `oldest` is the first one it still has after
   *   that time
   */
  readonly reason:
    | { readonly _tag: "BeforeFirst"; readonly first: Head }
    | { readonly _tag: "NotYet"; readonly latest: Head }
    | { readonly _tag: "Unavailable"; readonly oldest: Head };
  readonly message: string;
}> {}
