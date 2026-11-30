import { Effect } from "effect";
import type * as Address from "../../primitives/Address.ts";
import { SignerError } from "../errors.ts";
import type { Signer } from "../service.ts";

/** The account that signs: the one asked for, or the first the signer holds. */
export const sender = (
  signer: Signer["Service"],
  from: Address.Address | undefined,
): Effect.Effect<Address.Address, SignerError> =>
  from !== undefined
    ? Effect.succeed(from)
    : Effect.flatMap(signer.accounts, ([first]) =>
        first === undefined
          ? Effect.fail(
              new SignerError({ reason: "Unauthorized", message: "The signer holds no account" }),
            )
          : Effect.succeed(first),
      );
