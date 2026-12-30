/**
 * ReCaps (ERC-5573): what a sign-in lets the site do for the account, in the
 * same signature. The grants are the last resource of the message, as data, and
 * the end of its statement, as sentences the user reads.
 *
 * ```text
 * Recap.fields(recap)   the statement and the resources to sign in with
 * Recap.of(message)     what a message grants, once its statement says the same
 * ```
 *
 * `encode`, `decode` and `statement` are the parts these two are made of. No
 * service, and no request.
 */
import { Effect, Option, Result, Schema } from "effect";
import * as Base64 from "effect/encoding/Base64";
import * as Base64Url from "effect/encoding/Base64Url";
import { RecapError } from "./errors.ts";
import type { Fields } from "./Siwe.ts";

export { RecapError as Error } from "./errors.ts";

/** What a site may do for an account, by resource, then by action. */
export interface Recap {
  /**
   * The actions of each resource, a URI. An action is written `namespace/name`, such as
   * `files/read`. It holds restrictions, any one of which allows it: `[{}]` allows it as it is,
   * and `[]` never does.
   */
  readonly att: Readonly<
    Record<string, Readonly<Record<string, ReadonlyArray<Readonly<Record<string, Schema.Json>>>>>>
  >;
  /** The CIDs of the ReCaps this one comes from, for a grant that was itself granted. */
  readonly prf?: ReadonlyArray<string>;
}

const PREFIX = "urn:recap:";
const PREAMBLE =
  "I further authorize the stated URI to perform the following actions on my behalf:";
const ABILITY = /^[a-zA-Z0-9.*_+-]+\/[a-zA-Z0-9.*_+-]+$/;

const failed = (message: string) => Result.fail(new RecapError({ message }));

/** How deep a restriction can go: it is read and written one call per level. */
const MAX_DEPTH = 100;
const isDeeper = (value: Schema.Json, levels: number): boolean =>
  typeof value === "object" &&
  value !== null &&
  (levels === 0 || Object.values(value).some((inner) => isDeeper(inner, levels - 1)));

/** Why it grants nothing that can be written, if so. */
const flaw = ({ att }: Recap): string | undefined => {
  const resources = Object.entries(att);
  if (resources.length === 0) return "A ReCap grants an action on one resource at least";
  for (const [resource, actions] of resources) {
    const names = Object.keys(actions);
    if (resource === "") return "The resource of a ReCap is a URI: got an empty text";
    if (names.length === 0) return `A ReCap grants one action at least on ${resource}: got none`;
    const wrong = names.find((name) => !ABILITY.test(name));
    if (wrong !== undefined) {
      return `An action of a ReCap is written namespace/name, in letters, digits and .*_+-: got ${JSON.stringify(wrong)}`;
    }
    if (Object.values(actions).some((all) => all.some((one) => isDeeper(one, MAX_DEPTH)))) {
      return `A restriction of a ReCap has ${MAX_DEPTH} levels at most: one on ${resource} has more`;
    }
  }
  return undefined;
};

/**
 * JSON with no spaces and the keys of every object in order, which `JSON.stringify` keeps to but
 * for keys that are numbers.
 */
const canonical = (value: Schema.Json): string => {
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const object = value as Readonly<Record<string, Schema.Json>>;
  const members = Object.keys(object).sort();
  return `{${members.map((key) => `${JSON.stringify(key)}:${canonical(object[key]!)}`).join(",")}}`;
};

const encodeResult = (recap: Recap): Result.Result<string, RecapError> => {
  const wrong = flaw(recap);
  if (wrong !== undefined) return failed(wrong);
  const { att, prf = [] } = recap;
  return Result.succeed(
    PREFIX + Base64Url.encode(canonical({ att, ...(prf.length === 0 ? {} : { prf }) })),
  );
};

/** Writes a ReCap as a URI: `urn:recap:` and its JSON, with its keys in order, in base64url. */
export const encode = (recap: Recap): Effect.Effect<string, RecapError> =>
  Effect.fromResult(encodeResult(recap));

const readJson = Schema.decodeUnknownResult(
  Schema.fromJsonString(
    Schema.Struct({
      att: Schema.Record(
        Schema.String,
        Schema.Record(Schema.String, Schema.Array(Schema.Record(Schema.String, Schema.Json))),
      ),
      prf: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
);

const decodeResult = (uri: string): Result.Result<Recap, RecapError> => {
  if (!uri.startsWith(PREFIX)) return failed(`A ReCap is a URI that starts with ${PREFIX}`);
  // Some wallets write the other alphabet of base64, or its padding.
  const read = Base64.decodeLenient(uri.slice(PREFIX.length)).pipe(
    Result.map((bytes) => new TextDecoder().decode(bytes)),
    Result.flatMap(readJson),
  );
  if (Result.isFailure(read)) {
    return failed(`The ReCap is not the JSON of ERC-5573 in base64url: ${read.failure.message}`);
  }
  const { att, prf = [] } = read.success;
  const recap: Recap = { att, ...(prf.length === 0 ? {} : { prf }) };
  const wrong = flaw(recap);
  return wrong === undefined ? Result.succeed(recap) : failed(wrong);
};

/**
 * Reads the URI of a ReCap. A resource is taken as it is written: WalletConnect
 * grants on `eip155`, which is no URI.
 */
export const decode = (uri: string): Effect.Effect<Recap, RecapError> =>
  Effect.fromResult(decodeResult(uri));

/**
 * The sentences of a ReCap, as ERC-5573 words them, after a statement of your
 * own when there is one.
 */
export const statement = (recap: Recap, before?: string): string => {
  const entries: Array<string> = [];
  for (const [resource, actions] of Object.entries(recap.att)) {
    const names = new Map<string, Array<string>>();
    for (const action of Object.keys(actions)) {
      const [namespace = "", name = ""] = action.split("/");
      const granted = names.get(namespace);
      if (granted === undefined) names.set(namespace, [`'${name}'`]);
      else granted.push(`'${name}'`);
    }
    for (const [namespace, granted] of names) {
      entries.push(
        ` (${entries.length + 1}) '${namespace}': ${granted.join(", ")} for '${resource}'.`,
      );
    }
  }
  return `${before ? `${before} ` : ""}${PREAMBLE}${entries.join("")}`;
};

const isRecap = (uri: string) => uri.startsWith(PREFIX);

/** The same ReCap, with its keys in the order they are written. */
const ordered = (recap: Recap): Recap => {
  const sorted = <A>(record: Readonly<Record<string, A>>) =>
    Object.keys(record)
      .sort()
      .map((key) => [key, record[key]!] as const);
  return {
    ...recap,
    att: Object.fromEntries(
      sorted(recap.att).map(([resource, actions]) => [
        resource,
        Object.fromEntries(sorted(actions)),
      ]),
    ),
  };
};

/**
 * The `statement` and the `resources` of a sign-in that grants a ReCap: spread
 * them in what `Siwe.signIn` or `Siwe.make` is given. Your own statement and
 * resources come first.
 */
export const fields = (
  recap: Recap,
  own: Pick<Fields, "statement" | "resources"> = {},
): Effect.Effect<
  { readonly statement: string; readonly resources: ReadonlyArray<string> },
  RecapError
> => {
  const { resources = [] } = own;
  if (resources.some(isRecap)) {
    return Effect.fail(
      new RecapError({ message: "A message holds one ReCap: use Recap.merge to make one of two" }),
    );
  }
  return Effect.map(encode(recap), (uri) => ({
    statement: statement(ordered(recap), own.statement),
    resources: [...resources, uri],
  }));
};

/**
 * What a message grants, or none. It fails when the user was not told: the
 * ReCap is not the last resource, or the statement does not end with its
 * sentences. The signature is `Siwe.verify`'s to check, before this.
 */
export const of = (
  message: Pick<Fields, "statement" | "resources">,
): Effect.Effect<Option.Option<Recap>, RecapError> =>
  Effect.suspend(() => {
    const { statement: said = "", resources = [] } = message;
    const at = resources.findIndex(isRecap);
    if (at === -1) return Effect.succeedNone;
    if (at !== resources.length - 1) {
      return Effect.fail(new RecapError({ message: "The ReCap is not the last of the resources" }));
    }
    return Effect.flatMap(decode(resources[at]!), (recap) =>
      said.endsWith(statement(recap))
        ? Effect.succeedSome(recap)
        : Effect.fail(
            new RecapError({ message: "The statement does not end with what the ReCap grants" }),
          ),
    );
  });

/** One ReCap that grants what both do. A restriction both have is kept once. */
export const merge = (self: Recap, that: Recap): Recap => {
  type Actions = Recap["att"][string];
  // Maps, and not objects: a resource is a name someone else chose, `__proto__` for one.
  const att = new Map<string, Map<string, Actions[string]>>();
  for (const recap of [self, that]) {
    for (const [resource, actions] of Object.entries(recap.att)) {
      const granted = att.get(resource) ?? new Map<string, Actions[string]>();
      att.set(resource, granted);
      for (const [action, restrictions] of Object.entries(actions)) {
        const all = [...(granted.get(action) ?? []), ...restrictions];
        granted.set(action, [...new Map(all.map((one) => [canonical(one), one])).values()]);
      }
    }
  }
  const prf = [...new Set([...(self.prf ?? []), ...(that.prf ?? [])])];
  return ordered({
    att: Object.fromEntries(
      Array.from(att, ([resource, actions]) => [resource, Object.fromEntries(actions)]),
    ),
    ...(prf.length === 0 ? {} : { prf }),
  });
};
