import { Context, type Effect, type Result } from "effect";
import type * as Revert from "../contract/Revert.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as BlockOverride from "../rpc/shapes/execution/BlockOverride.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type * as Transport from "../transport/service.ts";
import { reader } from "./batching/reader.ts";

/** One read as a reader gets it: encoded, with its block decided. */
export interface Request {
  readonly to: Address.Address | undefined;
  readonly data: Hex.Hex;
  /** Already resolved: `"latest"` when nothing was said. */
  readonly block: BlockId.BlockId;
  readonly from?: Address.Address;
  readonly gas?: bigint;
  readonly stateOverride?: StateOverride.StateOverride;
  readonly blockOverride?: BlockOverride.BlockOverride;
  /** Whether the read may share an `eth_call` with others. */
  readonly batch: boolean;
  /** Set for `Call.blockNumber` and its kind: lets a reader use the plain `eth_` method. */
  readonly state?:
    | { readonly _tag: "blockNumber" | "timestamp" | "chainId" | "baseFee" | "gasLimit" }
    | { readonly _tag: "balance"; readonly account: Address.Address }
    | { readonly _tag: "blockHash"; readonly block: bigint };
}

/** Runs `eth_call`s. Replace it to change how reads reach the node. */
export interface Reader {
  /** The returned bytes, or the revert data as a failure. */
  readonly call: (
    request: Request,
  ) => Effect.Effect<Hex.Hex, Revert.Unknown | Transport.Error, Transport.Transport>;
  /** Several at once, each with its own outcome. Optional: `Call.all` uses it to leave without waiting. */
  readonly callMany?: (
    requests: ReadonlyArray<Request>,
  ) => Effect.Effect<
    ReadonlyArray<Result.Result<Hex.Hex, Revert.Unknown>>,
    Transport.Error,
    Transport.Transport
  >;
}

export const Reader: Context.Reference<Reader> = Context.Reference<Reader>(
  "@ethect/core/Call/Reader",
  { defaultValue: () => reader },
);
