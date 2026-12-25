import { Config, Effect, Redacted } from "effect";

/**
 * A secret of the environment, by the name of its variable, read through Effect's `Config`: a
 * `ConfigProvider` of the program answers in place of the environment. The spaces around it are
 * dropped. One that is not set, or is empty, is `undefined`. The value is in no failure: the one of
 * `Config` may quote it, so it is left behind, and what is wrong is said in words.
 */
export const variable = (
  name: string,
): Effect.Effect<Redacted.Redacted<string> | undefined, "it cannot be read"> =>
  Config.withDefault(Config.String(name), "").pipe(
    Effect.map((value) =>
      value.trim() === "" ? undefined : Redacted.make(value.trim(), { label: name }),
    ),
    Effect.mapError(() => "it cannot be read" as const),
  );
