/**
 * A signature as Ethereum holds it: `r`, `s`, and which of the two points of
 * the curve at `r` signed. As bytes it is `r ‖ s ‖ v`, 65 of them.
 */
import { Result } from "effect";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import { SignatureError } from "./errors.ts";
import * as Secp256k1 from "./Secp256k1.ts";

export { SignatureError as Error } from "./errors.ts";

/** A signature a signer can be recovered from. */
export interface Signature {
  readonly r: bigint;
  readonly s: bigint;
  /** The parity of the `y` of the point that signed: what a transaction carries, and `v - 27`. */
  readonly yParity: 0 | 1;
}

/** `r` and `s`, and the last byte of the signature when it has 65. */
interface Parsed {
  readonly r: bigint;
  readonly s: bigint;
  readonly v: string | undefined;
}

const SIGNATURE_REGEXP = /^0x([0-9a-fA-F]{64})([0-9a-fA-F]{64})([0-9a-fA-F]{2})?$/;

/** What `v` says of the parity: 0 and 1 are the parity itself, 27 and 28 are the parity plus 27. */
const parities: Readonly<Record<string, 0 | 1>> = { "00": 0, "01": 1, "1b": 0, "1c": 1 };

const fail = (message: string) => Result.fail(new SignatureError({ message }));

/** 32 bytes as hex digits. */
const digits = (scalar: bigint) => scalar.toString(16).padStart(64, "0");

/**
 * The same signature with `s` in the lower half of the order, the only half a
 * node takes (EIP-2). The other half is the same signature mirrored: its point
 * has the other parity.
 */
const canonical = (signature: Signature): Signature =>
  signature.s > Secp256k1.order / 2n
    ? {
        r: signature.r,
        s: Secp256k1.order - signature.s,
        yParity: signature.yParity === 0 ? 1 : 0,
      }
    : signature;

/** Reads 64 or 65 bytes. `r` and `s` have to be in the curve's range. */
const parse = (signature: string): Result.Result<Parsed, SignatureError> => {
  const [, r, s, v] = SIGNATURE_REGEXP.exec(signature) ?? [];
  if (r === undefined || s === undefined) {
    return fail("Expected a signature: 65 bytes of 0x-prefixed hex, r ‖ s ‖ v, or 64 without v");
  }
  const parsed = { r: BigInt(`0x${r}`), s: BigInt(`0x${s}`), v: v?.toLowerCase() };
  return [parsed.r, parsed.s].every((scalar) => scalar > 0n && scalar < Secp256k1.order)
    ? Result.succeed(parsed)
    : fail("The r and the s of a signature are above zero and below the order of the curve");
};

/** The signature of 65 bytes, with the parity its `v` says. */
const withParity = ({ r, s, v }: Parsed): Result.Result<Signature, SignatureError> => {
  const yParity = v === undefined ? undefined : parities[v];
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

/** The signatures the bytes can be: the one their `v` says, or one of each parity when they have none. */
const candidates = (parsed: Parsed): Result.Result<ReadonlyArray<Signature>, SignatureError> =>
  parsed.v === undefined
    ? Result.succeed(
        ([0, 1] as const).map((yParity) => canonical({ r: parsed.r, s: parsed.s, yParity })),
      )
    : Result.map(withParity(parsed), (signature) => [signature]);

/**
 * A signature made elsewhere, by a KMS or an HSM, as one a transaction can
 * carry: the signature of `address` for `digest`.
 *
 * - 65 bytes, `r ‖ s ‖ v`: read as {@link fromHex} reads them, then checked to
 *   recover `address`.
 * - 64 bytes, `r ‖ s`: the parity is the one that recovers `address`.
 *
 * A signature that does not recover `address` is of another key or of another
 * digest: it fails here, before a node is given a transaction from a stranger.
 * A high `s` is flipped either way.
 */
export const recoverable = (
  signature: Hex.Hex,
  digest: Hash.Hash,
  address: Address.Address,
): Result.Result<Signature, SignatureError> =>
  Result.flatMap(Result.flatMap(parse(signature), candidates), (signatures) => {
    const found = signatures.find(
      (candidate) => Result.getOrUndefined(Secp256k1.recover(digest, candidate)) === address,
    );
    return found === undefined
      ? fail(`The signature does not recover ${address} from the digest ${digest}`)
      : Result.succeed(found);
  });
