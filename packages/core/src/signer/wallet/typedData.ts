import { Result } from "effect";
import { digest } from "../../crypto/TypedData.ts";
import { domainType } from "../../crypto/typedData/types.ts";
import type { TypedData } from "../service.ts";

/**
 * Typed data as the JSON text `eth_signTypedData_v4` takes, with every
 * `bigint` in decimal.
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
          const declared = Object.hasOwn(types, "EIP712Domain")
            ? types
            : { EIP712Domain: domainType(domain).fields, ...types };
          return JSON.stringify({ domain, message, primaryType, types: declared }, (_, value) =>
            typeof value === "bigint" ? value.toString() : value,
          );
        },
        catch: () => "it cannot be written as JSON",
      }),
  );
