/**
 * A signature in DER, as OpenSSL, a KMS and an HSM write it:
 *
 * ```text
 * 30, the size of the rest | 02, the size of r, r | 02, the size of s, s
 * ```
 *
 * `r` and `s` are signed integers with no byte too many: one whose first bit is set has a zero in
 * front, and one with zeros in front is shorter than 32 bytes. Each signature has one writing.
 */
import { DER } from "@noble/curves/abstract/der.js";
import { Predicate, Result } from "effect";
import { word } from "../../internal/integer.ts";
import type * as Hex from "../../primitives/Hex.ts";
import * as Bytes from "../bytes.ts";
import { SignatureError } from "../errors.ts";
import { inRange, outOfRange } from "./hex.ts";

/** The most bytes of an integer below the order: 32, and the zero in front of a first bit. */
const LONGEST = 33;

/** Reads a signature in DER, and writes it as `r ‖ s`: 64 bytes, with no parity. */
export const fromDer = (der: Hex.Hex | Uint8Array): Result.Result<Hex.Hex, SignatureError> =>
  Result.flatMap(
    Result.try({
      try: () =>
        DER.toSig(Predicate.isUint8Array(der) ? der : (Bytes.whole(der) ?? Bytes.empty), LONGEST),
      catch: () =>
        new SignatureError({
          reason: { _tag: "InvalidSignature" },
          message: "Expected a signature in DER: a list of two integers, r and s, and nothing else",
        }),
    }),
    ({ r, s }): Result.Result<Hex.Hex, SignatureError> =>
      inRange(r, s) ? Result.succeed(`0x${word(r)}${word(s)}` as const) : outOfRange(),
  );
