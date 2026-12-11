/**
 * `src/crypto/TypedData.ts`, `typedData/elementary.ts` and `typedData/types.ts`
 * copied as they are, with one change: hex digits become bytes through a table
 * (`fromDigits` below) instead of `Bytes.fromDigits`, which runs `parseInt` on
 * a `slice` per byte. Everything else, the checks and the failures, is the same.
 */
// @ts-nocheck -- a copy of library code, checked where it lives
import { Predicate, Result } from "effect";
import { Address, Hash, Hex } from "@ethect/core";
import { TypedDataError } from "../../../../core/dist/crypto/errors.mjs";

const CODES = (() => {
  const codes = new Uint8Array(128).fill(255);
  for (let digit = 0; digit < 10; digit++) codes[48 + digit] = digit;
  for (let letter = 0; letter < 6; letter++) codes[65 + letter] = codes[97 + letter] = 10 + letter;
  return codes;
})();
const Bytes = {
  fromDigits: (digits: string): Uint8Array => {
    const out = new Uint8Array(digits.length / 2);
    for (let index = 0, at = 0; index < out.length; index++, at += 2) {
      out[index] = (CODES[digits.charCodeAt(at)]! << 4) | CODES[digits.charCodeAt(at + 1)]!;
    }
    return out;
  },
};

// ---------------------------------------------------------------- typedData/types.ts
/** The structs of typed data, each as the list of its fields. */
export type Types = Record<string, ReadonlyArray<{ readonly name: string; readonly type: string }>>;

/** A type that is an array: what it is an array of, and how many when that is fixed. */
export const ARRAY_REGEXP = /^(.+)\[(\d*)\]$/;

/** Every pair of brackets a type ends with. */
const BRACKETS_REGEXP = /(\[\d*\])+$/;
const NAME_REGEXP = /^[A-Za-z0-9_$:]+$/;
// What reads as a type of Solidity, sizes that do not exist included: others would read `uint7` as one.
const SOLIDITY_REGEXP = /^(address|bool|string|(u?int|bytes)\d*)$/;

/** The fields a domain can have, in the order of the standard. */
const domainFields = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
  { name: "salt", type: "bytes32" },
];

/** What a type is once it is no array: `Person` for `Person[2][]`. */
const itemOf = (type: string): string => type.replace(BRACKETS_REGEXP, "");

const isField = (u: unknown): u is Types[string][number] =>
  Predicate.isReadonlyObject(u) && Predicate.isString(u.name) && Predicate.isString(u.type);

/**
 * `EIP712Domain` for a domain: the fields it has, in the order of the
 * standard. A field the standard does not define cannot be hashed, and is
 * returned as `stray`.
 */
export const domainType = (
  domain: Readonly<Record<string, unknown>>,
): { readonly fields: Types[string]; readonly stray: string | undefined } => ({
  fields: domainFields.filter(({ name }) => domain[name] != null),
  stray: Object.keys(domain).find(
    (key) => domain[key] != null && !domainFields.some(({ name }) => name === key),
  ),
});

/**
 * What keeps the types from being hashed, if anything: a struct under the name
 * of a type of Solidity, or a field whose type is neither declared nor one of
 * Solidity's.
 */
export const problem = (types: Types): string | undefined => {
  for (const [name, fields] of Object.entries(types)) {
    if (!NAME_REGEXP.test(name) || SOLIDITY_REGEXP.test(name)) {
      return `The type ${name} cannot be declared: a struct is named by letters, digits, _, $ and :, and not as a type of Solidity is`;
    }
    if (!Array.isArray(fields)) return `The type ${name} is not a list of fields`;
    for (const field of fields) {
      if (!isField(field)) return `The type ${name} has a field with no name or no type`;
      const type = itemOf(field.type);
      if (!Object.hasOwn(types, type) && !isElementary(type)) {
        return `${name}.${field.name} is of type ${field.type}, which is neither declared nor a type of Solidity`;
      }
    }
  }
  return undefined;
};

/** The structs a struct uses, in alphabetical order: those of its fields, and theirs. */
const used = (types: Types, struct: string): ReadonlyArray<string> => {
  const found = new Set<string>();
  const pending = [struct];
  while (pending.length > 0) {
    const name = itemOf(pending.pop()!);
    if (found.has(name) || !Object.hasOwn(types, name)) continue;
    found.add(name);
    for (const field of types[name]!) pending.push(field.type);
  }
  found.delete(struct);
  return [...found].sort();
};

/**
 * A struct as the standard writes it, `Mail(Person from,Person to,string contents)`,
 * followed by the structs it uses.
 */
export const encodeType = (types: Types, struct: string): string =>
  [struct, ...used(types, struct)]
    .map(
      (name) => `${name}(${types[name]!.map((field) => `${field.type} ${field.name}`).join(",")})`,
    )
    .join("");

// ---------------------------------------------------------------- typedData/elementary.ts
/** 32 bytes, as 64 hex digits. */
export type Word = string;

const INTEGER_REGEXP = /^(u?)int([1-9]\d*)$/;
const BYTES_REGEXP = /^bytes([1-9]\d*)$/;
// As JSON carries an integer a number cannot hold. No longer than 256 bits can be.
const DIGITS_REGEXP = /^(-?\d{1,78}|0x[0-9a-fA-F]{1,64})$/;

/** The hash of words that follow each other, as a word. */
export const hashed = (words: string): Word => Hash.keccak256(Bytes.fromDigits(words)).slice(2);

/** An integer as a word, in two's complement when it is negative. */
const word = (value: bigint): Word => BigInt.asUintN(256, value).toString(16).padStart(64, "0");

/** The least and the greatest value of an integer type: `uint8` to `uint256`, `int8` to `int256`. */
const range = (type: string): readonly [least: bigint, greatest: bigint] | undefined => {
  const [, unsigned, size] = INTEGER_REGEXP.exec(type) ?? [];
  const bits = Number(size);
  if (!(bits >= 8 && bits <= 256 && bits % 8 === 0)) return undefined;
  const half = 2n ** BigInt(bits - 1);
  return unsigned === "u" ? [0n, 2n * half - 1n] : [-half, half - 1n];
};

/** The size of a fixed bytes type: `bytes1` to `bytes32`. */
const size = (type: string): number | undefined => {
  const bytes = Number(BYTES_REGEXP.exec(type)?.[1]);
  return bytes >= 1 && bytes <= 32 ? bytes : undefined;
};

/** The integer a value stands for: a bigint, a safe number, or digits in a string. */
const toBigInt = (value: unknown): bigint | undefined => {
  if (Predicate.isBigInt(value)) return value;
  if (Predicate.isNumber(value)) return Number.isSafeInteger(value) ? BigInt(value) : undefined;
  return Predicate.isString(value) && DIGITS_REGEXP.test(value) ? BigInt(value) : undefined;
};

/** Whether `type` is a type of Solidity that typed data can have. */
export const isElementary = (type: string): boolean =>
  ["address", "bool", "bytes", "string"].includes(type) ||
  range(type) !== undefined ||
  size(type) !== undefined;

/**
 * The word of a value of an elementary type: the value itself when it fits in
 * one, the hash of its bytes for `bytes` and `string`. `undefined` when the
 * value is not one of that type.
 */
export const encodeElementary = (type: string, value: unknown): Word | undefined => {
  if (type === "address") return Address.isAddress(value) ? word(BigInt(value)) : undefined;
  if (type === "bool") return Predicate.isBoolean(value) ? word(value ? 1n : 0n) : undefined;
  if (type === "string") {
    return Predicate.isString(value) ? Hash.keccak256Utf8(value).slice(2) : undefined;
  }
  if (type === "bytes") {
    const bytes = Hex.isHex(value) ? Result.getOrUndefined(Hex.toBytesResult(value)) : undefined;
    return bytes === undefined ? undefined : Hash.keccak256(bytes).slice(2);
  }
  const fixed = size(type);
  if (fixed !== undefined) {
    // fixed bytes are at the start of their word
    return Hex.isHex(value) && value.length === 2 + fixed * 2
      ? value.slice(2).toLowerCase().padEnd(64, "0")
      : undefined;
  }
  const bounds = range(type);
  const integer = toBigInt(value);
  if (bounds === undefined || integer === undefined) return undefined;
  return integer >= bounds[0] && integer <= bounds[1] ? word(integer) : undefined;
};

// ---------------------------------------------------------------- TypedData.ts
type Encoded = Result.Result<Word, TypedDataError>;

/**
 * How deep a value can be nested. A value that contains itself never ends, and
 * is refused here rather than followed.
 */
const MAX_DEPTH = 64;

const fail = (message: string) => Result.fail(new TypedDataError({ message }));

/** A failure that names the value it is about by where it is: `Mail.to.wallet`, `Order.offer[1]`. */
const failAt = (path: ReadonlyArray<string>, problem: string) =>
  fail(`${path.join("")} ${problem}`);

/** Hashes values of the declared types. */
const hasher = (types: Types) => {
  const structs = new Map(
    Object.entries(types).map(([name, fields]) => [
      name,
      { name, fields, typeHash: Hash.keccak256Utf8(encodeType(types, name)).slice(2) },
    ]),
  );
  type Struct = typeof structs extends Map<string, infer S> ? S : never;

  const struct = (type: Struct, value: unknown, path: ReadonlyArray<string>): Encoded =>
    Predicate.isReadonlyObject(value)
      ? Result.map(
          Result.all(
            type.fields.map((field) =>
              encode(field.type, value[field.name], [...path, `.${field.name}`]),
            ),
          ),
          (words) => hashed(type.typeHash + words.join("")),
        )
      : failAt(path, `is not of type ${type.name}`);

  const array = (type: string, value: unknown, path: ReadonlyArray<string>): Encoded => {
    const [, of = "", length = ""] = ARRAY_REGEXP.exec(type) ?? [];
    if (!Array.isArray(value)) return failAt(path, `is not of type ${type}`);
    if (length !== "" && value.length !== Number(length)) {
      return failAt(path, `has ${value.length} items, and ${type} takes ${length}`);
    }
    return Result.map(
      // every index is visited, a hole included
      Result.all(Array.from(value, (item, index) => encode(of, item, [...path, `[${index}]`]))),
      (words) => hashed(words.join("")),
    );
  };

  const encode = (type: string, value: unknown, path: ReadonlyArray<string>): Encoded => {
    if (value === undefined) return failAt(path, "is missing");
    if (path.length > MAX_DEPTH) return failAt(path, "is nested too deep");
    const declared = structs.get(type);
    if (declared !== undefined) return struct(declared, value, path);
    if (ARRAY_REGEXP.test(type)) return array(type, value, path);
    const word = encodeElementary(type, value);
    return word === undefined ? failAt(path, `is not of type ${type}`) : Result.succeed(word);
  };

  return (type: string, value: unknown) => encode(type, value, [type]);
};

/**
 * The digest of typed data. The types are checked before anything is hashed:
 * every type a field has is declared or one of Solidity's, the primary type is
 * declared, and the message has every field.
 *
 * `EIP712Domain` is built from the fields the domain has, unless the types
 * declare it.
 */
export const digest = (data: any): Result.Result<Hash.Hash, TypedDataError> => {
  if (!Predicate.isReadonlyObject(data)) return fail("Typed data is not an object");
  const { domain, message, primaryType } = data;
  if (!Predicate.isReadonlyObject(domain)) return fail("The domain is not an object");
  if (!Predicate.isReadonlyObject(data.types)) return fail("The types are not an object");
  if (!Predicate.isString(primaryType)) return fail("The primary type is not a name");

  const built = domainType(domain);
  const declared = Object.hasOwn(data.types, "EIP712Domain");
  if (!declared && built.stray !== undefined) {
    return fail(`The domain has the field ${built.stray}, which EIP-712 does not define`);
  }
  const types: Types = declared ? data.types : { ...data.types, EIP712Domain: built.fields };
  const unhashable = problem(types);
  if (unhashable !== undefined) return fail(unhashable);
  if (!Object.hasOwn(types, primaryType)) {
    return fail(`The primary type ${primaryType} is not declared`);
  }
  // typed data whose primary type is the domain is the domain alone
  const domainOnly = primaryType === "EIP712Domain";
  if (!domainOnly && !Predicate.isReadonlyObject(message)) {
    return fail("The message is not an object");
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
