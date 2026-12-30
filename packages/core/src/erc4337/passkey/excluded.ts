import { Effect } from "effect";
import { SignerError } from "../../signer/errors.ts";
import type { CreateOptions } from "../Passkey.ts";

/**
 * Refuses to make a passkey for the domain of the page when one to exclude is for a domain above
 * it. A browser looks for those of one domain alone: it would find none, and make a second one on
 * the same device in silence. A page that gives its `rpId` chose it.
 */
export const oneDomain = (
  hostname: string,
  rpId: string | undefined,
  exclude: NonNullable<CreateOptions["exclude"]>,
): Effect.Effect<void, SignerError> => {
  if (rpId !== undefined) return Effect.void;
  for (const one of exclude) {
    if (typeof one === "string" || one.rpId === undefined) continue;
    if (!hostname.endsWith(`.${one.rpId}`)) continue;
    return Effect.fail(
      new SignerError({
        reason: { _tag: "Unknown" },
        message: `The passkey ${one.id} to exclude is for ${one.rpId}, and this one would be for ${hostname}: the browser would not find it, and the device would have two. Give create rpId: "${one.rpId}"`,
      }),
    );
  }
  return Effect.void;
};
