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

type Encoded = Result.Result<Elementary.Word, TypedDataError>;

/**
 * How deep a value can be nested. A value that contains itself never ends, and
 * is refused here rather than followed.
 */
const MAX_DEPTH = 64;

const fail = (message: string) => Result.fail(new TypedDataError({ message }));

/**
 * A failure that names the value it is about by where it is: `Mail.to.wallet`, `Order.offer[1]`.
 */
const failAt = (path: ReadonlyArray<string>, problem: string) =>
  fail(`${path.join("")} ${problem}`);

/** Hashes values of the declared types. */
const hasher = (types: Types) => {
  const typeHashes = new Map<string, Elementary.Word>();

  /**
   * The hash of a struct's type, made once, when a value of it is met: an app may declare
   * thousands.
   */
  const typeHash = (name: string): Elementary.Word => {
    const known = typeHashes.get(name);
    if (known !== undefined) return known;
    const made = Hash.keccak256Utf8(encodeType(types, name)).slice(2);
    typeHashes.set(name, made);
    return made;
  };

  const struct = (name: string, value: unknown, path: ReadonlyArray<string>): Encoded =>
    Predicate.isReadonlyObject(value)
      ? Result.map(
          Result.all(
            types[name]!.map((field) =>
              encode(field.type, value[field.name], [...path, `.${field.name}`]),
            ),
          ),
          (words) => Elementary.hashed(typeHash(name) + words.join("")),
        )
      : failAt(path, `is not of type ${name}`);

  const array = (type: string, value: unknown, path: ReadonlyArray<string>): Encoded => {
    const [, of = "", length = ""] = ARRAY_REGEXP.exec(type) ?? [];
    if (!Array.isArray(value)) return failAt(path, `is not of type ${type}`);
    if (length !== "" && value.length !== Number(length)) {
      return failAt(path, `has ${value.length} items, and ${type} takes ${length}`);
    }
    return Result.map(
      // every index is visited, a hole included
      Result.all(Array.from(value, (item, index) => encode(of, item, [...path, `[${index}]`]))),
      (words) => Elementary.hashed(words.join("")),
    );
  };

  const encode = (type: string, value: unknown, path: ReadonlyArray<string>): Encoded => {
    if (value === undefined) return failAt(path, "is missing");
    if (path.length > MAX_DEPTH) return failAt(path, "is nested too deep");
    if (Object.hasOwn(types, type)) return struct(type, value, path);
    if (ARRAY_REGEXP.test(type)) return array(type, value, path);
    const word = Elementary.encode(type, value);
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
export const digest = (data: TypedData): Result.Result<Hash.Hash, TypedDataError> => {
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
