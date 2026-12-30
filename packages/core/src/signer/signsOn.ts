import { Effect } from "effect";
import { SignerError } from "./errors.ts";
import type { TypedData } from "./service.ts";
import { chainOf } from "./wallet/typedData.ts";

/**
 * Whether an account that is a contract signs this typed data. Its signature is good on the chain it
 * is on, and on no other: typed data that names another one is refused before anybody is asked, as a
 * wallet does. A key signs for any chain, and needs none of this.
 */
export const signsOn = (chainId: number, data: TypedData): Effect.Effect<void, SignerError> => {
  const asked = chainOf(data);
  return asked === undefined || asked === chainId
    ? Effect.void
    : Effect.fail(
        new SignerError({
          reason: { _tag: "ChainMismatch" },
          message: `The typed data is for chain ${asked}, and the account signs on chain ${chainId}: no contract of chain ${asked} would take its signature. Sign with the account of chain ${asked}`,
        }),
      );
};
