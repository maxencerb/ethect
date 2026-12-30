/**
 * EIP-712: the digest of typed data, which is what `eth_signTypedData_v4`
 * signs.
 *
 * A struct is hashed as the hash of its type followed by one 32-byte word per
 * field: the value itself when it fits in a word, and the hash of a struct, of
 * an array, of `bytes` or of a `string`.
 */
import { Predicate, Result } from "effect";
import * as Hash from "../primitives/Hash.ts";
import type { TypedData } from "../signer/service.ts";
import * as Bytes from "./bytes.ts";
import { TypedDataError } from "./errors.ts";
import * as Elementary from "./typedData/elementary.ts";
import { ARRAY_REGEXP, domainType, encodeType, problem, type Types } from "./typedData/types.ts";

export { TypedDataError as Error } from "./errors.ts";

/** What is wrong with a value, and where it is: `Mail.to.wallet`, `Order.offer[1]`. */
interface Refused {
  readonly path: string;
  readonly problem: string;
}

type Encoded = Result.Result<Elementary.Word, Refused>;

/** The word of a value that is `depth` values deep in the message. */
type Encoder = (value: unknown, depth: number) => Encoded;

/**
 * How deep a value can be nested. A value that contains itself never ends, and
 * is refused here rather than followed.
 */
const MAX_DEPTH = 64;

/** The most items an array can have: the words of one more are longer than a text can be. */
const MAX_ITEMS = 2 ** 23 - 1;

const fail = (tag: TypedDataError["reason"]["_tag"], message: string) =>
  Result.fail(new TypedDataError({ reason: { _tag: tag }, message }));

const refused = (problem: string, path = ""): Encoded => Result.fail({ path, problem });

/**
 * The same encoder, for structs and arrays: an object met again has the word it had. A value can
 * hold one object in many places, which `structuredClone` keeps: 60 arrays, each twice in the next,
 * would be followed 2^60 times.
 */
const once = (encode: Encoder): Encoder => {
  const words = new Map<unknown, Encoded>();
  return (value, depth) => {
    const known = words.get(value);
    if (known !== undefined) return known;
    const word = encode(value, depth);
    if (Result.isSuccess(word)) words.set(value, word);
    return word;
  };
};

/**
 * Hashes values of the declared types.
 *
 * It stops at the first value that is refused: one that contains itself twice would be followed
 * 2^64 times. The path is written on the way out, so a value that is hashed pays nothing for it.
 */
const hasher = (types: Types) => {
  const encoders = new Map<string, Encoder>();

  /** What hashes the values of a type, made once, when a value of it is met: an app may declare thousands. */
  const encoderOf = (type: string): Encoder => {
    const known = encoders.get(type);
    if (known !== undefined) return known;
    const made = Object.hasOwn(types, type)
      ? once(structOf(type))
      : ARRAY_REGEXP.test(type)
        ? once(arrayOf(type))
        : elementaryOf(type);
    encoders.set(type, made);
    return made;
  };

  const elementaryOf = (type: string): Encoder => {
    const encode = Elementary.encoderOf(type);
    return (value) => {
      const word = encode(value);
      return word === undefined ? refused(`is not of type ${type}`) : Result.succeed(word);
    };
  };

  const structOf = (name: string): Encoder => {
    const fields = types[name]!;
    const typeHash = Hash.keccak256Utf8(encodeType(types, name)).slice(2);
    return (value, depth) => {
      if (!Predicate.isReadonlyObject(value)) return refused(`is not of type ${name}`);
      let words = typeHash;
      for (const field of fields) {
        const word = encode(field.type, value[field.name], depth + 1);
        if (Result.isFailure(word)) return within(`.${field.name}`, word.failure);
        words += word.success;
      }
      return Result.succeed(Elementary.hashed(words));
    };
  };

  const arrayOf = (type: string): Encoder => {
    const [, of = "", length = ""] = ARRAY_REGEXP.exec(type) ?? [];
    return (value, depth) => {
      if (!Array.isArray(value)) return refused(`is not of type ${type}`);
      if (length !== "" && value.length !== Number(length)) {
        return refused(`has ${value.length} items, and ${type} takes ${length}`);
      }
      if (value.length > MAX_ITEMS) return refused(`has more than ${MAX_ITEMS} items`);
      let words = "";
      // every index is visited, a hole included
      for (let index = 0; index < value.length; index++) {
        const word = encode(of, value[index], depth + 1);
        if (Result.isFailure(word)) return within(`[${index}]`, word.failure);
        words += word.success;
      }
      return Result.succeed(Elementary.hashed(words));
    };
  };

  const within = (step: string, { path, problem }: Refused) => refused(problem, step + path);

  const encode = (type: string, value: unknown, depth: number): Encoded => {
    if (value === undefined) return refused("is missing");
    if (depth > MAX_DEPTH) return refused("is nested too deep");
    return encoderOf(type)(value, depth);
  };

  return (type: string, value: unknown): Result.Result<Elementary.Word, TypedDataError> =>
    Result.mapError(
      encode(type, value, 1),
      ({ path, problem }) =>
        new TypedDataError({
          reason: { _tag: "InvalidValue" },
          message: `${type}${path} ${problem}`,
        }),
    );
};

/** What a domain has and its type leaves out: whoever reads it takes all of it for signed. */
const unsigned = (domain: TypedData["domain"], fields: Types[string]): string | undefined => {
  const signed = new Set(fields.map(({ name }) => name));
  return Object.keys(domain).find((key) => domain[key] != null && !signed.has(key));
};

/**
 * The digest of typed data. The types are checked before anything is hashed.
 * Every type a field has is declared or one of Solidity's, and the primary type
 * is declared. Each field of the message is checked as it is hashed.
 *
 * `EIP712Domain` is built from the fields the domain has, unless the types
 * declare it. A field of the domain that it leaves out is refused.
 */
export const digest = (data: TypedData): Result.Result<Hash.Hash, TypedDataError> => {
  if (!Predicate.isReadonlyObject(data)) return fail("InvalidValue", "Typed data is not an object");
  const { domain, message, primaryType } = data;
  if (!Predicate.isReadonlyObject(domain)) {
    return fail("InvalidDomain", "The domain is not an object");
  }
  if (!Predicate.isReadonlyObject(data.types)) {
    return fail("InvalidDefinition", "The types are not an object");
  }
  if (!Predicate.isString(primaryType)) {
    return fail("InvalidDefinition", "The primary type is not a name");
  }

  const declared = Object.hasOwn(data.types, "EIP712Domain");
  const types: Types = declared ? data.types : { ...data.types, EIP712Domain: domainType(domain) };
  const unhashable = problem(types);
  if (unhashable !== undefined) return fail("InvalidDefinition", unhashable);
  const extra = unsigned(domain, types["EIP712Domain"]!);
  if (extra !== undefined) {
    return fail(
      "InvalidDomain",
      `The domain has the field ${extra}, which ${declared ? "EIP712Domain does not declare" : "EIP-712 does not define"}: it would not be signed`,
    );
  }
  if (!Object.hasOwn(types, primaryType)) {
    return fail("InvalidDefinition", `The primary type ${primaryType} is not declared`);
  }
  // typed data whose primary type is the domain is the domain alone
  const domainOnly = primaryType === "EIP712Domain";
  if (!domainOnly && !Predicate.isReadonlyObject(message)) {
    return fail("InvalidValue", "The message is not an object");
  }

  const hash = hasher(types);
  return Result.map(
    Result.all([
      hash("EIP712Domain", domain),
      domainOnly ? Result.succeed("") : hash(primaryType, message),
    ]),
    (hashes) => Hash.keccak256(Bytes.fromDigits(`1901${hashes.join("")}`)),
  );
};

/** A struct as the standard writes it, with those it uses: what its type hash is the hash of. */
export const typeOf = (types: Types, struct: string): Result.Result<string, TypedDataError> => {
  const unhashable = problem(types);
  if (unhashable !== undefined) return fail("InvalidDefinition", unhashable);
  return Object.hasOwn(types, struct)
    ? Result.succeed(encodeType(types, struct))
    : fail("InvalidDefinition", `The type ${struct} is not declared`);
};

/** The hash of one struct: what the digest has after the hash of the domain. */
export const structHash = (
  types: Types,
  struct: string,
  value: unknown,
): Result.Result<Hash.Hash, TypedDataError> =>
  Result.flatMap(typeOf(types, struct), () =>
    Result.map(hasher(types)(struct, value), (word) => `0x${word}` as Hash.Hash),
  );

/** The hash of a domain, whose type is the fields it has. */
export const separator = (
  domain: TypedData["domain"],
): Result.Result<Hash.Hash, TypedDataError> => {
  if (!Predicate.isReadonlyObject(domain)) {
    return fail("InvalidDomain", "The domain is not an object");
  }
  const fields = domainType(domain);
  const extra = unsigned(domain, fields);
  return extra === undefined
    ? structHash({ EIP712Domain: fields }, "EIP712Domain", domain)
    : fail("InvalidDomain", `The domain has the field ${extra}, which EIP-712 does not define`);
};
