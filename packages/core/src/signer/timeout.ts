import { Duration, Effect, Option } from "effect";
import { asDuration } from "../internal/duration.ts";
import { answeredWithin } from "../internal/limit.ts";
import { quoted } from "../internal/quoted.ts";
import { SignerError } from "./errors.ts";

/**
 * Gives a person this long to sign, then fails with `TimedOut`. A limit that is no duration, from a
 * configuration, fails with what `refused` makes of the message, before anybody is asked.
 */
export const signedWithin =
  <E2>(timeout: Duration.Input, refused: (message: string) => E2) =>
  <A, E, R>(signing: Effect.Effect<A, E, R>): Effect.Effect<A, E | E2 | SignerError, R> => {
    const given = asDuration(timeout);
    if (Option.isNone(given)) {
      const message = `\`timeout\` is a duration, as "2 minutes" is, and "${quoted(timeout)}" is not: nobody was asked`;
      return Effect.fail(refused(message));
    }
    return answeredWithin(given.value, () =>
      Effect.fail(
        new SignerError({
          reason: { _tag: "TimedOut" },
          message:
            "Nobody signed before the time limit was over. The wallet may still show its prompt, if it was asked: a signature given there now reaches nobody",
        }),
      ),
    )(signing);
  };
