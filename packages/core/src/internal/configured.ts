/**
 * What a program says with Effect's `Config`: the URL of a node, a private key. It is read when a
 * layer is built.
 *
 * A `ConfigError` may quote the value it refuses, and here that is a secret. So it is left behind,
 * and what a `Config` asks for is written down as it asks: a failure says which variable to set, or
 * to correct, and nothing of what is in it.
 */
import { type Config, ConfigProvider, Effect, Redacted } from "effect";

/** A text, or a secret one. */
type Text = string | URL | Redacted.Redacted<string>;

/** What was read, without the spaces around it. A secret is labelled with its variable. */
export interface Configured<out A> {
  readonly value: A;
  /** What was asked for: `RPC_URL`, or several when the `Config` is made of several. */
  readonly names: ReadonlyArray<string>;
}

/** Why nothing was read. */
export interface Unread {
  /**
   * - `absent`: the last of `names` is not set, or is empty
   * - `unreadable`: the source of the last of `names` could not be read
   * - `refused`: it is set, and the `Config` does not take what it holds
   */
  readonly wrong: "absent" | "unreadable" | "refused";
  readonly names: ReadonlyArray<string>;
}

/** The last of what was asked for: the one that is not there, or the one that gave the value. */
export const last = (names: ReadonlyArray<string>): string => names.at(-1) ?? "";

/** Names, as a sentence says them. A `Config` that asks for nothing has none. */
export const placed = (names: ReadonlyArray<string>): string => {
  if (names.length === 0) return "the Config";
  return `the variable${names.length === 1 ? "" : "s"} ${names.join(" and ")}`;
};

/** What is wrong with a variable that gave nothing, in the words of a failure. */
export const missed = ({ names, wrong }: Unread): string =>
  `${placed(names.slice(-1))} ${wrong === "unreadable" ? "cannot be read" : "is not set, or is empty"}`;

/** The text of a value. A secret that was wiped has none. */
const textOf = (value: Text): string | undefined => {
  try {
    return String(Redacted.isRedacted(value) ? Redacted.value(value) : value).trim();
  } catch {
    return undefined;
  }
};

/**
 * What a `Config` says, with the names it asked for. Files of secrets end with a line break, so the
 * spaces around a text are dropped. A text that is empty then is one that is not set.
 */
export const configured = <A extends Text>(
  config: Config.Config<A>,
): Effect.Effect<Configured<A>, Unread> =>
  Effect.suspend(() => {
    const names: Array<string> = [];
    /** Whether the source had the last thing it was asked for. */
    let isThere = true;
    const noting = (provider: ConfigProvider.ConfigProvider) =>
      ConfigProvider.make((path) => {
        // as the environment writes a path: `Config.nested("RPC")` of `URL` is `RPC_URL`
        const name = path.join("_");
        if (!names.includes(name)) names.push(name);
        return Effect.tap(provider.load(path), (node) =>
          Effect.sync(() => void (isThere = node !== undefined)),
        );
      });
    return config.pipe(
      Effect.updateService(ConfigProvider.ConfigProvider, noting),
      Effect.mapError(({ cause }): Unread => {
        if (cause._tag === "SourceError") return { wrong: "unreadable", names };
        return { wrong: isThere ? "refused" : "absent", names };
      }),
      Effect.flatMap((value): Effect.Effect<Configured<A>, Unread> => {
        const text = textOf(value);
        if (text === undefined || text === "") return Effect.fail({ wrong: "absent", names });
        if (!Redacted.isRedacted(value)) {
          return Effect.succeed({ value: (typeof value === "string" ? text : value) as A, names });
        }
        const secret = Redacted.make(text, { label: value.label ?? last(names) });
        return Effect.succeed({ value: secret as A, names });
      }),
    );
  });
