/** What a `Redacted` holds, read with no error of its own: `Redacted.value` throws once it is wiped. */
import { Predicate, Redacted, Result } from "effect";

/** What a secret holds. A secret that was wiped holds nothing any more. */
export const reveal = (secret: Redacted.Redacted<unknown>): unknown =>
  Result.getOrUndefined(Result.try(() => Redacted.value(secret)));

/** The text a secret holds, or none: what is no text is no key, whatever its type says. */
export const revealText = (secret: Redacted.Redacted<string>): string => {
  const held = reveal(secret);
  return Predicate.isString(held) ? held : "";
};

/**
 * The text of a secret that somebody chose, such as a password. `name` is what a message calls it.
 * What is no string is a defect: a variable that is not set would be the password "undefined".
 */
export const textOf = (name: string, secret: Redacted.Redacted<string>): string => {
  const held = Result.try((): unknown => Redacted.value(secret));
  if (Result.isFailure(held)) throw new Error(`The ${name} cannot be read: it was wiped`);
  if (Predicate.isString(held.success)) return held.success;
  throw new Error(
    `Expected a ${name} that is a string, got ${typeof held.success}: check where it is read from, such as a variable that is not set`,
  );
};
