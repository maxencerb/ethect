import { Duration, Option, Result } from "effect";

/**
 * How long an option lasts, in milliseconds, or what to say of one that is no time, or none above
 * zero. It may come from a configuration, as anything: `"120"` has no unit.
 */
export const lasting = (
  name: string,
  given: Duration.Input,
  example: string,
): Result.Result<number, string> => {
  const millis = Option.match(Duration.fromInput(given), {
    onNone: () => 0,
    onSome: Duration.toMillis,
  });
  if (millis > 0) return Result.succeed(millis);
  const said = typeof given === "number" ? String(given) : JSON.stringify(given);
  return Result.fail(
    `\`${name}\` is a duration above zero, as "${example}" is, and ${said} is not`,
  );
};
