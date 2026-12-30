/**
 * Every signature has a mirror with another `s`, for the same key and digest. Of the two, one is
 * in the upper half of the order of the curve: since Homestead (EIP-2), no chain takes it.
 */
import { SignatureError } from "../errors.ts";
import * as Secp256k1 from "../Secp256k1.ts";

/** Whether an `s` is the one of the two that no chain takes. */
export const isUpper = (s: bigint): boolean => s > Secp256k1.order / 2n;

/** What a signature with such an `s` is refused with. */
export const refusedUpper = () =>
  new SignatureError({
    reason: { _tag: "InvalidSignature" },
    message:
      "The s of the signature is in the upper half of the order of the curve: a chain takes the lower one",
  });
