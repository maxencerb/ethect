import { Result } from "effect";
import { declared, failingFunction } from "../json/item.ts";
import { read, structsOf, texts } from "./signature.ts";
import type { CheckedFn, ParseFn } from "./types.ts";

/**
 * A function from its human-readable signature. The structs it uses by name
 * are given beside it, each as its own signature.
 *
 * A signature that does not parse does not compile, and the message says why.
 * When the program runs, it gives a function whose every use fails.
 */
export const parse = <
  const Signature extends string,
  const Structs extends ReadonlyArray<string> = readonly [],
>(
  signature: CheckedFn<Signature, Structs>,
  options?: { readonly structs: Structs },
): ParseFn<Signature, Structs> => {
  const text = typeof signature === "string" ? signature : "";
  const item = read(text, structsOf(texts(options?.structs)));
  if (Result.isFailure(item)) {
    return failingFunction(item.failure.name ?? "", item.failure.message)([]) as never;
  }
  const declaration = item.success === undefined ? undefined : declared(item.success);
  const define =
    declaration?.kind === "function"
      ? declaration.define
      : failingFunction(
          item.success?.name ?? "",
          `${JSON.stringify(text)} is not the signature of a function`,
        );
  return define([]) as never;
};
