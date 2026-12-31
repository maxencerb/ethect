import { type Duration, Effect } from "effect";
import type * as Address from "../primitives/Address.ts";
import * as Signer from "../signer/Signer.ts";
import { signText } from "../signer/local/signing.ts";
import { signedWithin } from "../signer/timeout.ts";
import { SiweMalformed } from "./errors.ts";
import { make, missingFields } from "./message.ts";
import type { Signed } from "./signed.ts";
import type { Failure, Fields } from "./Siwe.ts";

const signed = Effect.fnUntraced(function* (fields: Parameters<typeof signIn>[0]) {
  if (fields == null) return yield* missingFields();
  const message = yield* make({ ...fields, address: fields.address ?? (yield* Signer.address) });
  const signature = yield* signText(message.text, message.address);
  return { message: message.text, signature };
});

/**
 * Writes the sign-in message and has the `Signer` in context sign it. What it
 * gives is what the server verifies.
 *
 * With a `timeout`, a person who does not answer in time gives one failure: a `Signer.Error`, reason
 * `TimedOut`. A phone over WalletConnect is told of the limit, and drops the question.
 *
 * ```text
 * service   Signer
 * wallet    eth_accounts, or the accounts of the connection, when `address` is left out
 *           personal_sign, of the text
 * ```
 */
export const signIn = (
  fields: Omit<Fields, "address"> & {
    /** Default: the first account of the signer. */
    readonly address?: Address.Address;
  },
  options?: {
    /**
     * How long the person has to sign: `"2 minutes"`. No limit by default. One that is no duration
     * asks nobody, and fails with a `Siwe.Malformed` whose `field` is `"timeout"`.
     */
    readonly timeout?: Duration.Input | undefined;
  },
): Effect.Effect<Signed, Failure, Signer.Signer> =>
  options?.timeout === undefined
    ? signed(fields)
    : signedWithin(
        options.timeout,
        (message) => new SiweMalformed({ field: "timeout", message }),
      )(signed(fields));
