/** The call a failure is of, and the failures a contract gives. */
import { Option } from "effect";
import * as Internal from "../contract/internal/failedCall.ts";
import type * as Address from "../primitives/Address.ts";

/** A call that failed: where it went, and the function with its arguments. */
export interface Failed {
  /** None for bytes run as the code of a deployment. */
  readonly to: Address.Address | undefined;
  /** The name of the function, or the selector of raw bytes. */
  readonly function: string;
  /** Empty for raw bytes. An amount is a `bigint`, which `JSON.stringify` refuses. */
  readonly args: ReadonlyArray<unknown>;
}

/**
 * Gives the call that failed, as data for a report: that of a read, inside `Call.all` too, and that
 * of a `Tx.Reverted` whose call is known. None for a failure of the node, which every read of one
 * request shares, for several calls a wallet ran as one, and for an error read back from JSON.
 *
 * ```ts
 * Effect.tapError((error) => Effect.logError("A read failed", Call.callOf(error)))
 * ```
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const callOf = (error: unknown): Option.Option<Failed> => {
  const call = Internal.callOf(error);
  return call === undefined
    ? Option.none()
    : Option.some({
        to: call.to,
        function: Internal.nameOf(call),
        args: typeof call.data === "object" ? call.data.args : [],
      });
};

/**
 * List: the tags of a read that failed for the contract, where the node answered: what
 * `Effect.catchTag` takes. An error the contract declares is added by its name,
 * `[...Call.contractTags, "Paused"]`. What is left is the node's: `Transport.Error`.
 *
 * ```ts
 * Erc20(token).symbol().pipe(Effect.catchTag(Call.contractTags, () => Effect.succeed("?")))
 * ```
 */
export const contractTags = ["AbiError", "RevertReason", "RevertPanic", "RevertUnknown"] as const;
