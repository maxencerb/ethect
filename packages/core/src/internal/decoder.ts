/**
 * A decoder read off a schema once, for what nodes answer: the same value
 * Schema decodes, from closures that know the shape, with no issue built and
 * no Effect run. Where it cannot be sure, it answers {@link invalid}, and the
 * caller decodes with Schema, which says what is wrong. The schema stays the
 * one definition: every check is the schema's own filter or the test that
 * filter says it runs, every transformation its own getter or the reading
 * that getter says it does (`plain.ts`).
 *
 * It reads the nodes the shapes of answers are made of: structs, arrays,
 * unions of any of their members, literals, strings, numbers, bigints,
 * booleans, `null`, `undefined` and unknown values, their checks, schemas that
 * hold themselves, and transformations between them. A schema with another
 * node, such as a class or a record, is decoded by Schema alone.
 *
 * The params of a request are written by it too: to encode is to decode with
 * the schema turned around (`SchemaAST.flip`), and theirs is a tuple.
 *
 * Schema's interpreter is the reference, read in effect 4.1.7 and 4.2.1, and
 * held by the tests since: what a struct does with a key that is absent, an
 * array with an element that is, a union with its members, a transformation
 * with what it is given.
 */
import { Exit, Option, SchemaAST } from "effect";
import type { Check } from "../primitives/Hex.ts";
import * as Plain from "./plain.ts";

/** What a decoder answers for a value Schema would refuse, or might. */
export const invalid: unique symbol = Symbol("invalid");

// What an absent key is to a decoder: Schema's interpreter has the same marker,
// which leaves pass on and the struct reads as an absent field.
const missing: unique symbol = Symbol("missing");

type Step = (input: unknown) => unknown;

/** Decodes as the schema does, or answers {@link invalid}. */
export type Decoder = (input: unknown) => unknown;

// The parse options of a decode with none given, which filters are passed.
const defaults: SchemaAST.ParseOptions = {};

// A node no decoder is built for: the whole schema is decoded by Schema.
class Unsupported {}

// The step of a node, for each way the hex of an answer is checked.
const steps = {
  shape: new WeakMap<SchemaAST.AST, Step>(),
  strict: new WeakMap<SchemaAST.AST, Step>(),
};

const step = (ast: SchemaAST.AST, check: Check): Step => {
  const kept = steps[check].get(ast);
  if (kept !== undefined) return kept;
  const built = encoded(ast, check);
  steps[check].set(ast, built);
  return built;
};

/**
 * Decodes through the transformations of `ast`, from its most encoded side to
 * its own node, as Schema's interpreter does: the last link's schema first,
 * then each transformation and the schema it leads to.
 */
const encoded = (
  ast: SchemaAST.AST,
  check: Check,
  links: ReadonlyArray<SchemaAST.Link> = ast.encoding ?? [],
): Step => {
  const own = checked(ast, check);
  if (links.length === 0) return own;
  const drops = dropsOf(links);
  if (drops !== undefined) {
    // what is not dropped is what the rest reads: read once, by the rest
    const { empty, instead } = drops;
    const rest = encoded(ast, check, links.slice(0, -1));
    return (input) => {
      if (input !== missing && !empty(input)) return rest(input);
      return instead === undefined ? missing : rest(instead());
    };
  }
  const from = links.map((link) => step(link.to, check));
  const transforms = links.map((link) => transformation(link.transformation));
  const last = links.length - 1;
  const wire = last === 0 ? typeOf(links[0]!.to) : undefined;
  const type = typeOfs[ast._tag];
  if (wire !== undefined && type !== undefined) {
    // a string read to a string or a bigint, the most common: one closure, the same steps
    const test = tester(ast, check);
    const read = reading(links[0]!.transformation);
    if (read !== undefined) {
      // and one call for the getter: a hash, an address, a quantity
      return (input) => {
        if (typeof input !== wire) return input === missing ? missing : invalid;
        const value = read(input);
        return typeof value === type && (test === undefined || test(value)) ? value : invalid;
      };
    }
    const transform = transforms[0]!;
    return (input) => {
      if (input !== missing && typeof input !== wire) return invalid;
      const value = transform(input);
      if (value === invalid || value === missing) return value;
      if (typeof value !== type) return invalid;
      return test === undefined || test(value) ? value : invalid;
    };
  }
  return (input) => {
    let value = from[last]!(input);
    for (let index = last; index >= 0; index--) {
      if (value === invalid) return invalid;
      value = transforms[index]!(value);
      if (index !== 0 && value !== invalid) value = from[index - 1]!(value);
    }
    return value === invalid ? invalid : own(value);
  };
};

/** What the first transformation of `links` drops, where it says so: that of a key that may be absent. */
const dropsOf = (links: ReadonlyArray<SchemaAST.Link> | undefined) => {
  const link = links?.at(-1)?.transformation;
  if (link === undefined || link._tag === "Middleware") return undefined;
  const getter = link.decode;
  return getter._tag === "TransformOptional" ? Plain.dropsOf(getter.transform) : undefined;
};

/**
 * The function of a getter that reads a value with no Effect and no option:
 * its own, or the reading it says it does. What it answers for a value it
 * fails on is of no type a leaf decodes to. `undefined` for any other getter.
 */
const reading = (
  link: SchemaAST.Link["transformation"],
): ((value: unknown) => unknown) | undefined => {
  if (link._tag === "Middleware") return undefined;
  const getter = link.decode;
  if (getter._tag === "Transform") return getter.transform;
  return getter._tag === "TransformEffect" ? Plain.readingOf(getter.transform) : undefined;
};

/** One getter of a transformation, read as the interpreter reads it. */
const transformation = (link: SchemaAST.Link["transformation"]): Step => {
  if (link._tag === "Middleware") throw new Unsupported();
  const getter = link.decode;
  switch (getter._tag) {
    case "Passthrough":
      return (value) => value;
    case "Transform": {
      const transform = getter.transform;
      return (value) => (value === missing ? missing : transform(value));
    }
    case "TransformOptional": {
      const transform = getter.transform;
      return (value) => fromOption(transform(toOption(value)));
    }
    case "TransformEffect": {
      const transform = getter.transform;
      // the reading the getter says it does with no Effect, or its Effect, done already
      const plain = Plain.readingOf(transform);
      if (plain !== undefined) {
        return (value) => {
          if (value === missing) return missing;
          const read = plain(value);
          return read === undefined ? invalid : read;
        };
      }
      return (value) => (value === missing ? missing : run(transform(value, defaults)));
    }
    case "TransformOptionalEffect": {
      const transform = getter.transform;
      return (value) => {
        const option = run(transform(toOption(value), defaults));
        return option === invalid ? invalid : fromOption(option as Option.Option<unknown>);
      };
    }
  }
};

const toOption = (value: unknown): Option.Option<unknown> =>
  value === missing ? Option.none() : Option.some(value);

const fromOption = (option: Option.Option<unknown>): unknown =>
  Option.isSome(option) ? option.value : missing;

// An effect that is done already, as a getter that checks returns it. One that
// still has work to do is left to Schema.
const run = (effect: unknown): unknown =>
  Exit.isExit(effect) && Exit.isSuccess(effect) ? effect.value : invalid;

/** The node of `ast` and its checks, which run on what it decoded, as Schema runs them. */
const checked = (ast: SchemaAST.AST, check: Check): Step => {
  const decode = node(ast, check);
  const test = tester(ast, check);
  if (test === undefined) return decode;
  return (input) => {
    const value = decode(input);
    if (value === invalid || value === missing) return value;
    return test(value) ? value : invalid;
  };
};

// Whether a value passes the checks of `ast`, which a filter answers with no issue.
const tester = (ast: SchemaAST.AST, check: Check): ((value: unknown) => boolean) | undefined => {
  if (ast.checks === undefined) return undefined;
  const tests = testsOf(ast.checks, ast, check);
  if (tests.length === 1) return tests[0];
  return (value) => {
    for (let index = 0; index < tests.length; index++) {
      if (!tests[index]!(value)) return false;
    }
    return true;
  };
};

// Each check as the test it says it runs, or as its filter, in the order Schema runs them.
const testsOf = (
  checks: SchemaAST.Checks,
  ast: SchemaAST.AST,
  as: Check,
): ReadonlyArray<(value: unknown) => boolean> =>
  checks.flatMap((check) => {
    if (check._tag === "FilterGroup") return testsOf(check.checks, ast, as);
    const run = check.run;
    return [
      Plain.testOf(check, as) ?? ((value: unknown) => run(value, ast, defaults) === undefined),
    ];
  });

const typeOfs: { readonly [Tag in SchemaAST.AST["_tag"]]?: string } = {
  String: "string",
  Number: "number",
  BigInt: "bigint",
  Boolean: "boolean",
};

// What `typeof` says of a value that `ast` reads, for a node that is no more than that.
const typeOf = (ast: SchemaAST.AST): string | undefined =>
  ast.encoding === undefined && ast.checks === undefined ? typeOfs[ast._tag] : undefined;

const same =
  (expected: unknown): Step =>
  (input) =>
    input === missing || input === expected ? input : invalid;

const typed =
  (type: string): Step =>
  (input) =>
    input === missing || typeof input === type ? input : invalid;

const node = (ast: SchemaAST.AST, check: Check): Step => {
  if ("encodingChecks" in ast && ast.encodingChecks !== undefined) throw new Unsupported();
  switch (ast._tag) {
    case "String":
      return typed("string");
    case "Number":
      return typed("number");
    case "BigInt":
      return typed("bigint");
    case "Boolean":
      return typed("boolean");
    case "Null":
      return same(null);
    case "Undefined":
      return same(undefined);
    case "Literal":
      return same(ast.literal);
    case "Unknown":
      return (input) => input;
    case "Objects":
      return struct(ast, check);
    case "Arrays":
      return array(ast, check);
    case "Union":
      return union(ast, check);
    case "Suspend": {
      // a schema that holds itself, as a call holds calls: read on the first value it is given
      let held: Step | undefined;
      return (input) => (held ??= step(ast.thunk(), check))(input);
    }
    default:
      throw new Unsupported();
  }
};

// Keys named after what every object inherits have to be its own.
const inherited = new Set<PropertyKey>([...Reflect.ownKeys(Object.prototype), "__proto__"]);

const struct = (ast: SchemaAST.Objects, check: Check): Step => {
  if (ast.indexSignatures.length > 0 || ast.propertySignatures.length === 0) {
    throw new Unsupported();
  }
  const fields = ast.propertySignatures.map((property) => {
    if (typeof property.name !== "string") throw new Unsupported();
    const drops = dropsOf(property.type.encoding);
    return {
      name: property.name,
      own: inherited.has(property.name),
      decode: step(property.type, check),
      optional: SchemaAST.isOptional(property.type),
      // whether `undefined` is an absent key, which decodes to one
      skipped: drops !== undefined && drops.instead === undefined && drops.empty(undefined),
    };
  });
  return (input) => {
    if (input === missing) return missing;
    if (typeof input !== "object" || input === null || Array.isArray(input)) return invalid;
    const record = input as Record<string, unknown>;
    // keys in the order of the fields, as Schema writes them
    const out: Record<string, unknown> = {};
    for (let index = 0; index < fields.length; index++) {
      const field = fields[index]!;
      const name = field.name;
      let read = field.own ? (Object.hasOwn(record, name) ? record[name] : missing) : record[name];
      if (read === undefined) {
        if (field.skipped) continue;
        // a second lookup, for a key that has to tell `undefined` from none
        if (!field.own && !(name in record)) read = missing;
      }
      const value = field.decode(read);
      if (value === invalid) return invalid;
      if (value === missing) {
        if (field.optional) continue;
        return invalid;
      }
      if (name === "__proto__") {
        Object.defineProperty(out, name, {
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      } else out[name] = value;
    }
    return out;
  };
};

/**
 * A list: a schema for each of the first places, and one for all after them. An answer has the
 * second alone, and the params of a method the first, where the last ones may be absent. A place
 * whose schema this module does not read is left to Schema, with its list, when it is given.
 */
const array = (ast: SchemaAST.Arrays, check: Check): Step => {
  if (ast.rest.length > 1) throw new Unsupported();
  const places = ast.elements.map((place) => read(place, check));
  const least = ast.elements.filter((place) => !SchemaAST.isOptional(place)).length;
  const [others = () => invalid] = ast.rest.map((other) => step(other, check));
  return (input) => {
    if (input === missing) return missing;
    if (!Array.isArray(input) || input.length < least) return invalid;
    // a copy, at its length from the start: each element is replaced by what it decodes to
    const out: Array<unknown> = [...input];
    for (let index = 0; index < out.length; index++) {
      const value = (index < places.length ? places[index]! : others)(out[index]);
      // an element that decodes to nothing leaves a hole, or fails: Schema says which
      if (value === invalid || value === missing) return invalid;
      out[index] = value;
    }
    return out;
  };
};

/**
 * What a member reads on the wire, by `typeof`, and a key it has to have with
 * one literal value. A member that cannot read a value is not tried on it: it
 * would fail, as Schema's index of candidates knows. The first that decodes
 * wins, as in Schema.
 */
interface Member {
  readonly decode: Step;
  readonly types: ReadonlySet<string> | undefined;
  readonly sentinel: { readonly key: string; readonly literal: unknown } | undefined;
}

/**
 * For a union of `null` and one other member that reads no `null`, in either
 * order, the step of that other member: `null` decodes to `null`, and any
 * other value is that member's to decode. `undefined` for any other union.
 */
const orNull = (ast: SchemaAST.Union, members: ReadonlyArray<Member>): Step | undefined => {
  if (members.length !== 2) return undefined;
  const nothing = ast.types.findIndex(
    (type) => type._tag === "Null" && type.checks === undefined && type.encoding === undefined,
  );
  if (nothing === -1) return undefined;
  const other = members[1 - nothing]!;
  return other.types !== undefined && !other.types.has("null") ? other.decode : undefined;
};

const union = (ast: SchemaAST.Union, check: Check): Step => {
  // one of: a value that two members read fails, which needs every member tried
  if (ast.options?.mode === "oneOf") throw new Unsupported();
  const members: ReadonlyArray<Member> = ast.types.map((type) => {
    const wire = mostEncoded(type);
    return { decode: step(type, check), types: readsOf(wire), sentinel: sentinelOf(wire) };
  });
  const nullable = orNull(ast, members);
  if (nullable !== undefined) {
    // a value or `null`, as most fields of an answer that may be absent: no member to look for
    return (input) => (input === null ? null : input === missing ? missing : nullable(input));
  }
  return (input) => {
    if (input === missing) return missing;
    const type = input === null ? "null" : Array.isArray(input) ? "array" : typeof input;
    for (let index = 0; index < members.length; index++) {
      const member = members[index]!;
      if (member.types !== undefined && !member.types.has(type)) continue;
      const sentinel = member.sentinel;
      if (
        sentinel !== undefined &&
        (input as Record<string, unknown>)[sentinel.key] !== sentinel.literal
      ) {
        continue;
      }
      const value = member.decode(input);
      if (value !== invalid) return value;
    }
    return invalid;
  };
};

const mostEncoded = (ast: SchemaAST.AST): SchemaAST.AST => {
  const links = ast.encoding;
  return links === undefined ? ast : mostEncoded(links[links.length - 1]!.to);
};

// The types a node reads on the wire, by `typeof` (`null` and arrays apart),
// or `undefined` for any.
const readsOf = (ast: SchemaAST.AST): ReadonlySet<string> | undefined => {
  switch (ast._tag) {
    case "String":
    case "Number":
    case "BigInt":
    case "Boolean":
      return new Set([ast._tag.toLowerCase()]);
    case "Null":
      return new Set(["null"]);
    case "Undefined":
      return new Set(["undefined"]);
    case "Literal":
      return new Set([ast.literal === null ? "null" : typeof ast.literal]);
    case "Objects":
      return new Set(["object"]);
    case "Arrays":
      return new Set(["array"]);
    case "Union": {
      const reads = new Set<string>();
      for (const type of ast.types) {
        const each = readsOf(mostEncoded(type));
        if (each === undefined) return undefined;
        for (const read of each) reads.add(read);
      }
      return reads;
    }
    default:
      return undefined;
  }
};

// A required key whose value on the wire is one literal: a struct whose key
// holds another value fails on it.
const sentinelOf = (ast: SchemaAST.AST): Member["sentinel"] => {
  if (ast._tag !== "Objects") return undefined;
  for (const property of ast.propertySignatures) {
    const wire = mostEncoded(property.type);
    if (
      typeof property.name === "string" &&
      !SchemaAST.isOptional(property.type) &&
      !SchemaAST.isOptional(wire) &&
      !inherited.has(property.name) &&
      wire._tag === "Literal" &&
      wire.checks === undefined
    ) {
      return { key: property.name, literal: wire.literal };
    }
  }
  return undefined;
};

/**
 * The decoder of `ast`, or `undefined` when it has a node this module does not
 * read. `check` is how the hex of an answer is checked (`Hex.Check`).
 *
 * ```text
 * "strict"   a value it decodes is what Schema decodes
 * "shape"    a value Schema decodes, it decodes to the same; it also decodes a value whose
 *            hex has the right form and digits that are none, which Schema refuses
 * ```
 *
 * For any other value, and where a getter throws, it answers {@link invalid}.
 */
export const compile = (ast: SchemaAST.AST, check: Check): Decoder | undefined => {
  let root: Step;
  try {
    root = step(ast, check);
  } catch {
    // a node it does not read, or one it fails to: Schema decodes alone
    return undefined;
  }
  return (input) => {
    try {
      const value = root(input);
      return value === missing ? invalid : value;
    } catch {
      // a getter that throws is a defect, which Schema reports
      return invalid;
    }
  };
};

/** The decoder of `ast`. Where there is none, one that leaves every value to Schema. */
export const read = (ast: SchemaAST.AST, check: Check): Decoder =>
  compile(ast, check) ?? (() => invalid);
