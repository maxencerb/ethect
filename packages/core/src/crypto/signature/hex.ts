/**
 * A signature as bytes: `r ‖ s ‖ v` in 65 of them, or `r ‖ s` in 64 when it
 * comes without the `v` that says which of two keys signed.
 */
import { Predicate, Result } from "effect";
import type * as Hex from "../../primitives/Hex.ts";
import { SignatureError } from "../errors.ts";
import * as Secp256k1 from "../Secp256k1.ts";
import type { Signature } from "../Signature.ts";

/** `r` and `s`, and the last byte of the signature when it has 65. */
export interface Parsed {
  readonly r: bigint;
  readonly s: bigint;
  readonly v: string | undefined;
}

const SIGNATURE_REGEXP = /^0x([0-9a-fA-F]{64})([0-9a-fA-F]{64})([0-9a-fA-F]{2})?$/;

/** What `v` says of the parity: 0 and 1 are the parity itself, 27 and 28 are the parity plus 27. */
const parities: Readonly<Record<string, 0 | 1>> = { "00": 0, "01": 1, "1b": 0, "1c": 1 };

export const fail = (message: string) => Result.fail(new SignatureError({ message }));

/** 32 bytes as hex digits, whatever the number: one written by hand may be out of the curve's range. */
const digits = (scalar: bigint) => BigInt.asUintN(256, scalar).toString(16).padStart(64, "0");

/**
 * The same signature with `s` in the lower half of the order, the only half a
 * node takes (EIP-2). The other half is the same signature mirrored: its point
 * has the other parity.
 */
const canonical = (signature: Signature): Signature =>
  signature.s > Secp256k1.order / 2n && signature.s < Secp256k1.order
    ? {
        r: signature.r,
        s: Secp256k1.order - signature.s,
        yParity: signature.yParity === 0 ? 1 : 0,
      }
    : signature;

/** Whether both are in the curve's range. */
const inRange = (r: bigint, s: bigint): boolean =>
  [r, s].every((scalar) => scalar > 0n && scalar < Secp256k1.order);

const outOfRange = () =>
  fail("The r and the s of a signature are above zero and below the order of the curve");

/** Reads 64 or 65 bytes. `r` and `s` have to be in the curve's range. */
const parse = (signature: unknown): Result.Result<Parsed, SignatureError> => {
  const [, r, s, v] = (Predicate.isString(signature) && SIGNATURE_REGEXP.exec(signature)) || [];
  if (r === undefined || s === undefined) {
    return fail("Expected a signature: 65 bytes of 0x-prefixed hex, r ‖ s ‖ v, or 64 without v");
  }
  const parsed = { r: BigInt(`0x${r}`), s: BigInt(`0x${s}`), v: v?.toLowerCase() };
  return inRange(parsed.r, parsed.s) ? Result.succeed(parsed) : outOfRange();
};

/** The signature of 65 bytes, with the parity its `v` says. */
const withParity = ({ r, s, v }: Parsed): Result.Result<Signature, SignatureError> => {
  if (v === undefined) {
    return fail(
      "Expected 65 bytes, got 64: r and s alone do not say which of two accounts signed. A compact signature (EIP-2098) is read by Signature.fromCompact",
    );
  }
  const yParity = parities[v];
  return yParity === undefined
    ? fail("Expected a signature of 65 bytes whose last one, v, is 0, 1, 27 or 28")
    : Result.succeed(canonical({ r, s, yParity }));
};

/** The 65 bytes of a signature, `r ‖ s ‖ v`, with `v` as 27 or 28: what signing a message gives. */
export const toHex = ({ r, s, yParity }: Signature): Hex.Hex =>
  `0x${digits(r)}${digits(s)}${yParity === 0 ? "1b" : "1c"}`;

/**
 * Reads the 65 bytes of a signature, `r ‖ s ‖ v`, with `v` as 0, 1, 27 or 28.
 * A high `s` is flipped, with its parity.
 */
export const fromHex = (signature: Hex.Hex): Result.Result<Signature, SignatureError> =>
  Result.flatMap(parse(signature), withParity);

const COMPACT_REGEXP = /^0x([0-9a-fA-F]{64})([0-9a-fA-F]{64})$/;

/** The bit of the second word that holds the parity: a low `s` never sets it. */
const PARITY = 1n << 255n;

/** The 64 bytes of EIP-2098: `r`, then `s` with the parity in its first bit. */
export const toCompact = (signature: Signature): Hex.Hex => {
  const { r, s, yParity } = canonical(signature);
  return `0x${digits(r)}${digits(yParity === 0 ? s : s | PARITY)}`;
};

/** Reads the 64 bytes of EIP-2098. */
export const fromCompact = (compact: unknown): Result.Result<Signature, SignatureError> => {
  const [, first, second] = (Predicate.isString(compact) && COMPACT_REGEXP.exec(compact)) || [];
  if (first === undefined || second === undefined) {
    return fail("Expected a compact signature: 64 bytes of 0x-prefixed hex, as EIP-2098 writes it");
  }
  const r = BigInt(`0x${first}`);
  const packed = BigInt(`0x${second}`);
  const s = BigInt.asUintN(255, packed);
  return inRange(r, s)
    ? Result.succeed(canonical({ r, s, yParity: packed < PARITY ? 0 : 1 }))
    : outOfRange();
};

/**
 * The signatures the bytes can be: the one their `v` says, or one of each
 * parity when they are 64 and have none.
 */
export const candidates = (
  signature: Hex.Hex,
): Result.Result<ReadonlyArray<Signature>, SignatureError> =>
  Result.flatMap(parse(signature), (parsed) =>
    parsed.v === undefined
      ? Result.succeed(
          ([0, 1] as const).map((yParity) => canonical({ r: parsed.r, s: parsed.s, yParity })),
        )
      : Result.map(withParity(parsed), (said) => [said]),
  );
