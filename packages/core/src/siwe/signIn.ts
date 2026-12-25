import { Duration, Effect, Option } from "effect";
import { answeredWithin } from "../internal/limit.ts";
import { quoted } from "../internal/quoted.ts";
import type * as Address from "../primitives/Address.ts";
import { SignerError } from "../signer/errors.ts";
import * as Signer from "../signer/Signer.ts";
import { SiweMalformed } from "./errors.ts";
import { make } from "./message.ts";
import type { Signed } from "./signed.ts";
import type { Failure, Fields } from "./Siwe.ts";

const signed = Effect.fnUntraced(function* (fields: Parameters<typeof signIn>[0]) {
  const message = yield* make({ ...fields, address: fields.address ?? (yield* Signer.address) });
  const signature = yield* Signer.signMessage(message.text, { from: message.address });
  return { message: message.text, signature };
});

const timedOut = () =>
  Effect.fail(
    new SignerError({
      reason: { _tag: "TimedOut" },
      message:
        "The time limit was over before the message was signed. The wallet may still ask: what it signs now is not used",
    }),
  );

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
): Effect.Effect<Signed, Failure, Signer.Signer> => {
  const timeout = options?.timeout;
  if (timeout === undefined) return signed(fields);
  const given = Number.isNaN(timeout) ? Option.none() : Duration.fromInput(timeout);
  if (Option.isSome(given)) return answeredWithin(given.value, timedOut)(signed(fields));
  return Effect.fail(
    new SiweMalformed({
      field: "timeout",
      message: `\`timeout\` is a duration, as "2 minutes" is, and "${quoted(timeout)}" is not: nobody was asked`,
    }),
  );
};
