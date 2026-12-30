import { Effect } from "effect";
import type * as Address from "../../primitives/Address.ts";
import { SignerError } from "../errors.ts";
import { Signer } from "../service.ts";

/** What holds accounts: any of the services of a signer. */
export interface Holds {
  readonly accounts: Effect.Effect<ReadonlyArray<Address.Address>, SignerError>;
}

/** The first account a signer holds. */
const first = (holds: Holds): Effect.Effect<Address.Address, SignerError> =>
  Effect.flatMap(holds.accounts, ([first]) =>
    first === undefined
      ? Effect.fail(
          new SignerError({
            reason: { _tag: "Unauthorized" },
            message: "The signer holds no account",
          }),
        )
      : Effect.succeed(first),
  );

/** Reads the first account of the signer: the one that signs when no `from` is given. */
export const address: Effect.Effect<Address.Address, SignerError, Signer> = Signer.use(first);

/**
 * The account that signs or sends: the one asked for, or the first the service holds. A
 * `Sender` is asked for its own accounts, which are not always those of the `Signer`.
 */
export const sender = (
  holds: Holds,
  from: Address.Address | undefined,
): Effect.Effect<Address.Address, SignerError> =>
  from === undefined ? first(holds) : Effect.succeed(from);
