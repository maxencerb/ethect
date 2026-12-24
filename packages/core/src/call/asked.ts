/** What a failure says of the call it is of, and the failures a contract gives. */
import { Option } from "effect";
import { callOf, nameOf } from "../contract/internal/asked.ts";
import type * as Address from "../primitives/Address.ts";

/** The call a failure is of: where it went, and the function with its arguments. */
export interface Asked {
  /** None for bytes run as the code of a deployment. */
  readonly to: Address.Address | undefined;
  /** The name of the function, or the selector of raw bytes. */
  readonly function: string;
  /** Empty for raw bytes. */
  readonly args: ReadonlyArray<unknown>;
}

/**
 * Gives the call a failure is of, as data for a log or a report: that of a read that failed, inside
 * `Call.all` too, and that of a `Tx.Reverted` whose call is known. None for a failure of the node,
 * which every read of one request shares, and for an error read back from JSON.
 *
 * ```ts
 * Effect.tapError((error) => Effect.logError("A read failed", Call.askedOf(error)))
 * ```
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const askedOf = (error: unknown): Option.Option<Asked> => {
  const call = callOf(error);
  return call === undefined
    ? Option.none()
    : Option.some({
        to: call.to,
        function: nameOf(call),
        args: typeof call.data === "object" ? call.data.args : [],
      });
};

/**
 * List: the tags of a read the contract refused, where the node answered: what `Effect.catchTag`
 * takes. An error the contract declares is added by its name, `[...Call.refusals, "Paused"]`. What
 * is left is the node's: `Transport.Error`.
 *
 * ```ts
 * Erc20(token).symbol().pipe(Effect.catchTag(Call.refusals, () => Effect.succeed("?")))
 * ```
 */
export const refusals = ["AbiError", "RevertReason", "RevertPanic", "RevertUnknown"] as const;
