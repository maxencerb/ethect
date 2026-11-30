import { Effect } from "effect";
import type * as Address from "../../primitives/Address.ts";
import { SignerError } from "../errors.ts";
import { Signer } from "../service.ts";

/** The first account a signer holds. */
const first = (signer: Signer["Service"]): Effect.Effect<Address.Address, SignerError> =>
  Effect.flatMap(signer.accounts, ([first]) =>
    first === undefined
      ? Effect.fail(
          new SignerError({ reason: "Unauthorized", message: "The signer holds no account" }),
        )
      : Effect.succeed(first),
  );

/** The first of them: the sender when no `from` is given. */
export const address: Effect.Effect<Address.Address, SignerError, Signer> = Signer.use(first);

/** The account that signs: the one asked for, or the first the signer holds. */
export const sender = (
  signer: Signer["Service"],
  from: Address.Address | undefined,
): Effect.Effect<Address.Address, SignerError> =>
  from === undefined ? first(signer) : Effect.succeed(from);
