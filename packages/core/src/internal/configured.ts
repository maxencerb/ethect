/**
 * What a program says with Effect's `Config`: the URL of a node, a private key. It is read when a
 * layer is built.
 *
 * A `ConfigError` may quote the value it refuses, and so may an error that a `Config.map` throws.
 * Here that is a secret, so both are left behind. What stays is each variable that was asked for, and
 * where the error is: a path, which holds no value. A failure says which variable to set, or to
 * correct, and nothing of what is in it.
 */
import { type Config, ConfigProvider, Effect, Exit, Redacted, type SchemaIssue } from "effect";

/** A text, or a secret one. */
type Text = string | URL | Redacted.Redacted<string>;

/** What was read, without the spaces around it. A secret is labelled with its variable. */
export interface Configured<out A> {
  readonly value: A;
  /** The variables it is made of: `RPC_URL`, or several when the `Config` is made of several. */
  readonly names: ReadonlyArray<string>;
}

/** Why nothing was read. */
export interface Unread {
  /**
   * - `absent`: the variable is not set, or is empty
   * - `unreadable`: the source of the variable could not be read
   * - `refused`: they are set, and the `Config` does not take what one of them holds
   * - `threw`: they are set, and a function of the `Config` threw on what they hold
   */
  readonly wrong: "absent" | "unreadable" | "refused" | "threw";
  /** The variables it is about: one, or all that a wrong value may be made of. */
  readonly names: ReadonlyArray<string>;
}

/** Names, as a sentence says them. A `Config` that asks for nothing has none. */
export const placed = (names: ReadonlyArray<string>): string => {
  if (names.length === 0) return "the Config";
  return `the variable${names.length === 1 ? "" : "s"} ${names.join(" and ")}`;
};

/** Why there is nothing, in the words of a failure. What was refused is said by who refuses it. */
export const missed = ({ names, wrong }: Unread): string => {
  if (wrong === "threw") {
    return `the Config threw${names.length === 0 ? "" : ` on what is in ${placed(names)}`}`;
  }
  return `${placed(names)} ${wrong === "unreadable" ? "cannot be read" : "is not set, or is empty"}`;
};

/** The text of a value. A secret that was wiped has none. */
const textOf = (value: Text): string => {
  try {
    return String(Redacted.isRedacted(value) ? Redacted.value(value) : value).trim();
  } catch {
    return "";
  }
};

type Path = ReadonlyArray<PropertyKey>;

/** A variable that was asked for, by the path the `Config` has for it. */
interface Asked {
  readonly path: Path;
  /** Its name in the source, which `ConfigProvider.nested` and `constantCase` change. */
  readonly name: string;
  /** Whether there is a text, and not only spaces. */
  readonly isSet: boolean;
}

const isIn = (path: Path, above: Path): boolean =>
  above.length <= path.length && above.every((part, index) => String(part) === String(path[index]));

/** Where an error is: the path of each thing that was wrong. */
const placesOf = (issue: SchemaIssue.Issue, path: Path = []): ReadonlyArray<Path> => {
  switch (issue._tag) {
    case "Pointer":
      return placesOf(issue.issue, [...path, ...issue.path]);
    case "Filter":
    case "Encoding":
      return placesOf(issue.issue, path);
    case "Composite":
    case "AnyOf": {
      const places = issue.issues.flatMap((each) => placesOf(each, path));
      return places.length === 0 ? [path] : places;
    }
    default:
      return [path];
  }
};

/**
 * What a `Config` says, with the variables it is made of. Files of secrets end with a line break, so
 * the spaces around a text are dropped. A text that is empty then is one that is not set.
 */
export const configured = <A extends Text>(
  config: Config.Config<A>,
): Effect.Effect<Configured<A>, Unread> =>
  Effect.suspend(() => {
    const asked: Array<Asked> = [];
    const noting = (provider: ConfigProvider.ConfigProvider) =>
      ConfigProvider.make((path) =>
        Effect.suspend(() => {
          // one for each source that is asked: a provider may have another after it
          const names: Array<string> = [];
          const source = provider.mapInput((to) => {
            // as the environment writes a path: `Config.nested("RPC")` of `URL` is `RPC_URL`
            names.push(to.join("_"));
            return to;
          });
          const loaded = Effect.suspend(() => source.load(path));
          return Effect.onExit(loaded, (exit) =>
            Effect.sync(() => {
              const node = Exit.isSuccess(exit) ? exit.value : undefined;
              // of the source that has it, or of the first: that is where it is set
              const name = names.at(node === undefined ? 0 : -1) ?? path.join("_");
              // the path of everything is of no variable
              if (name !== "") asked.push({ path, name, isSet: !!node?.value?.trim() });
            }),
          );
        }),
      );

    /** The variables that have a text, or all of them when none has: what a value is made of. */
    const given = (some: ReadonlyArray<Asked> = asked) => {
      const set = some.filter(({ isSet }) => isSet);
      return [...new Set((set.length === 0 ? some : set).map(({ name }) => name))];
    };

    /**
     * What is wrong at a path. It is said of the nearest variable that was asked for: the path of a
     * record goes on with its keys, which are a part of what is in the variable.
     */
    const wrongAt = (path: Path): Unread => {
      let at: Asked | undefined;
      for (const each of asked) {
        if (isIn(path, each.path) && !(at && isIn(at.path, each.path))) at = each;
      }
      const below = asked.filter((each) => isIn(each.path, at?.path ?? []));
      return at === undefined || below.some(({ isSet }) => isSet)
        ? { wrong: "refused", names: given(below) }
        : { wrong: "absent", names: [at.name] };
    };

    return config.pipe(
      Effect.updateService(ConfigProvider.ConfigProvider, noting),
      Effect.mapError(({ cause }): Unread => {
        // nothing is asked after a source that cannot be read
        if (cause._tag === "SourceError") {
          return { wrong: "unreadable", names: asked.slice(-1).map(({ name }) => name) };
        }
        const wrongs = placesOf(cause.issue).map(wrongAt);
        return wrongs.find(({ wrong }) => wrong === "absent") ?? wrongs[0]!;
      }),
      Effect.catchDefect(() => Effect.fail<Unread>({ wrong: "threw", names: given() })),
      Effect.flatMap((value): Effect.Effect<Configured<A>, Unread> => {
        const text = textOf(value);
        const names = given();
        if (text === "") {
          const absent = asked.find(({ isSet }) => !isSet);
          return Effect.fail(
            absent === undefined
              ? { wrong: "refused", names }
              : { wrong: "absent", names: [absent.name] },
          );
        }
        if (!Redacted.isRedacted(value)) {
          return Effect.succeed({ value: (typeof value === "string" ? text : value) as A, names });
        }
        const label = value.label ?? names.join(" and ");
        return Effect.succeed({ value: Redacted.make(text, { label }) as A, names });
      }),
    );
  });
