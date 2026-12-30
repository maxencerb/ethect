/**
 * EIP-191: the digest of a message as `personal_sign` signs it. The message
 * goes after a prefix that says how long it is, so that it can never be the
 * bytes of a transaction.
 */
import { Result } from "effect";
import * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import * as Bytes from "./bytes.ts";

const encoder = new TextEncoder();

/** A message after its prefix: text as its UTF-8 bytes, `raw` as those bytes. */
export const prefixed = (
  message: string | { readonly raw: Hex.Hex },
): Result.Result<Uint8Array, Hex.Error> =>
  Result.map(
    typeof message === "string"
      ? Result.succeed(encoder.encode(message))
      : Bytes.wholeResult(message.raw),
    (bytes) =>
      Bytes.concat([encoder.encode(`\x19Ethereum Signed Message:\n${bytes.length}`), bytes]),
  );

/** The digest of a message, given as {@link prefixed} takes it. */
export const digest = (
  message: string | { readonly raw: Hex.Hex },
): Result.Result<Hash.Hash, Hex.Error> => Result.map(prefixed(message), Hash.keccak256);
