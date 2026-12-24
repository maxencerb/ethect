/**
 * An EIP-7702 authorization: the hash its account signs, and the account that signed one.
 *
 * ```text
 * keccak256(0x05 ‖ rlp([chainId, address, nonce]))
 * ```
 */
import { Result } from "effect";
import type * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import type * as Authorization from "../rpc/shapes/chain/Authorization.ts";
import type { UnsignedAuthorization } from "../signer/Signer.ts";
import { SignatureError, type TransactionError } from "./errors.ts";
import * as Rlp from "./Rlp.ts";
import * as Secp256k1 from "./Secp256k1.ts";
import { isUpper, refusedUpper } from "./signature/upper.ts";
import { quantity, sized } from "./transaction/write.ts";

/**
 * What is signed of an authorization: one to sign holds numbers, and one that is signed bigints.
 */
type Unsigned = UnsignedAuthorization | Authorization.Authorization;

/** The byte before the list: no transaction starts with it, so none can be signed by mistake. */
const MAGIC = Uint8Array.of(5);

export const digest = ({
  chainId,
  address,
  nonce,
}: Unsigned): Result.Result<Hash.Hash, TransactionError> =>
  Result.map(
    Result.all([
      quantity("chainId", chainId),
      sized("address", address, 20),
      quantity("nonce", nonce, 8),
    ]),
    (items) => Hash.keccak256(Rlp.encode(items, MAGIC)),
  );

const refused = (message: string) => Result.fail(new SignatureError({ message }));

/** An `r` or an `s`. What is no integer is zero, which the curve refuses. */
const scalar = (hex: Hex.Hex): bigint => (Hex.isHex(hex) && hex.length > 2 ? BigInt(hex) : 0n);

/**
 * The account that signed an authorization, by the rules of the chain: a parity that is no
 * parity, or an `s` in the upper half of the order, is signed by nobody.
 */
export const recover = (
  signed: Authorization.Authorization,
): Result.Result<Address.Address, SignatureError> => {
  const { yParity } = signed;
  if (yParity !== 0 && yParity !== 1) return refused(`yParity is neither 0 nor 1: ${yParity}`);
  const [r, s] = [scalar(signed.r), scalar(signed.s)];
  if (isUpper(s)) return Result.fail(refusedUpper());
  return Result.mapError(
    Result.flatMap(digest(signed), (digest) => Secp256k1.recover(digest, { r, s, yParity })),
    ({ message }) => new SignatureError({ message }),
  );
};
