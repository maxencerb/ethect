import { Predicate, Result } from "effect";
import { digest } from "../../crypto/TypedData.ts";
import { ARRAY_REGEXP, domainType, type Types } from "../../crypto/typedData/types.ts";
import * as Address from "../../primitives/Address.ts";
import type { TypedData } from "../service.ts";

/** A chain id as typed data writes an integer: a bigint, a number, or digits in a string. */
const DIGITS_REGEXP = /^(\d+|0x[0-9a-fA-F]+)$/;

/**
 * The chain typed data is for: the `chainId` of its domain. A domain without
 * one is for no chain, and so is one whose `chainId` is no number.
 */
export const chainOf = ({ domain }: TypedData): number | undefined => {
  const chainId = domain["chainId"];
  const written =
    Predicate.isBigInt(chainId) ||
    (Predicate.isNumber(chainId) && Number.isSafeInteger(chainId)) ||
    (Predicate.isString(chainId) && DIGITS_REGEXP.test(chainId));
  return written ? Number(BigInt(chainId)) : undefined;
};

/**
 * How many values the text has at most: some 10 MB of it. JSON writes an object in each place it
 * is in, and the digest reads it once: 60 arrays, each twice in the next, would be 2^60 of them.
 */
const MOST = 2 ** 20;

/** Counts values, and throws past the most there are. */
const counter = () => {
  let values = 0;
  return () => {
    if (++values > MOST) throw new Error(`There are more than ${MOST} values`);
  };
};

/**
 * A value of `type` as a wallet is given it: every address in it in its EIP-55
 * form, as every address is written, and the rest as it is. The value is one
 * the digest took, so it ends, and each of its addresses is valid.
 */
const written = (
  types: Types,
  type: string,
  value: unknown,
  count: ReturnType<typeof counter>,
): unknown => {
  count();
  if (Object.hasOwn(types, type)) {
    if (!Predicate.isReadonlyObject(value)) return value;
    const struct: Record<string, unknown> = { ...value };
    for (const { name, type: of } of types[type]!) {
      if (Object.hasOwn(value, name)) struct[name] = written(types, of, value[name], count);
    }
    return struct;
  }
  const of = ARRAY_REGEXP.exec(type)?.[1];
  if (of !== undefined) {
    return Array.isArray(value) ? value.map((item) => written(types, of, item, count)) : value;
  }
  return type === "address" && Predicate.isString(value)
    ? Result.match(Address.makeResult(value), {
        onFailure: () => value,
        onSuccess: Address.checksum,
      })
    : value;
};

/**
 * Typed data as the JSON text `eth_signTypedData_v4` takes, with every
 * `bigint` in decimal and every address in its EIP-55 form.
 *
 * The data is checked first as a local key checks it, so that a wallet signs
 * what a key would: typed data with no digest is a failure, with the reason as
 * its message. `EIP712Domain` is declared from the fields the domain has when
 * the types leave it out: a wallet given no `EIP712Domain` may hash the domain
 * as an empty one.
 */
export const toJson = (data: TypedData): Result.Result<string, string> =>
  Result.flatMap(
    Result.mapError(digest(data), (error) => error.message),
    () =>
      Result.try({
        try: () => {
          const { domain, message, primaryType, types } = data;
          const read = counter();
          const wrote = counter();
          const declared = Object.hasOwn(types, "EIP712Domain")
            ? types
            : { EIP712Domain: domainType(domain).fields, ...types };
          return JSON.stringify(
            {
              domain: written(declared, "EIP712Domain", domain, read),
              // typed data whose primary type is the domain hashes no message
              message:
                primaryType === "EIP712Domain"
                  ? message
                  : written(declared, primaryType, message, read),
              primaryType,
              types: declared,
            },
            (_, value) => {
              wrote(); // a field that the types do not declare is written, and was not read
              return typeof value === "bigint" ? value.toString() : value;
            },
          );
        },
        catch: () => "it cannot be written as JSON",
      }),
  );
