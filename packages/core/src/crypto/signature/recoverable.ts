import { Result } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type { SignatureError } from "../errors.ts";
import * as Secp256k1 from "../Secp256k1.ts";
import type { Signature } from "../Signature.ts";
import { candidates, fail } from "./hex.ts";

/**
 * The bytes of a signature as the signature of `address` for `digest`, which
 * they have to be.
 *
 * - 65 bytes, `r ‖ s ‖ v`: the parity is the one `v` says, and it has to
 *   recover `address`.
 * - 64 bytes, `r ‖ s`, as a KMS or an HSM gives them: the parity is the one
 *   that recovers `address`.
 *
 * A signature that does not recover `address` is of another key or of another
 * digest. A high `s` is flipped either way.
 */
export const recoverable = (
  signature: Hex.Hex,
  digest: Hash.Hash,
  address: Address.Address,
): Result.Result<Signature, SignatureError> =>
  Result.flatMap(candidates(signature), (signatures) => {
    const found = signatures.find(
      (candidate) => Result.getOrUndefined(Secp256k1.recover(digest, candidate)) === address,
    );
    return found === undefined
      ? fail("NoSigner", `The signature does not recover ${address} from the digest ${digest}`)
      : Result.succeed(found);
  });
