/**
 * A transaction to its bytes, and to the hash its account signs. What a signer needs of
 * `Transaction`, and all it ships of it: nothing here reads bytes back.
 */
import { Result } from "effect";
import * as Hash from "../../primitives/Hash.ts";
import * as Bytes from "../bytes.ts";
import type { TransactionError } from "../errors.ts";
import * as Rlp from "../Rlp.ts";
import type { Signature } from "../Signature.ts";
import type { Unsigned } from "../Transaction.ts";
import { layouts, problemOf, type Type, typeOf } from "./layouts.ts";
import * as V from "./v.ts";
import { empty, invalid, item, quantity } from "./write.ts";

/**
 * What ends the list. Signed, it is the signature. Not signed, a typed
 * transaction ends with its fields, and a legacy one with its chain id and two
 * zeros: what makes its signature good for that chain only (EIP-155).
 */
const ending = (
  type: Type,
  { chainId }: Unsigned,
  signature: Signature | undefined,
): Result.Result<ReadonlyArray<Rlp.Item>, TransactionError> => {
  const chain = chainId === undefined ? undefined : BigInt(chainId);
  if (signature === undefined) {
    return Result.succeed(
      type === "legacy" && chain !== undefined ? [Bytes.fromUint(chain), empty, empty] : [],
    );
  }
  const { r, s, yParity } = signature;
  // two zeros are what a legacy transaction ends with before it is signed
  if (r === 0n || s === 0n) return invalid("The r and the s of a signature are above zero");
  return Result.all([
    quantity("v", type === "legacy" ? V.write(chain, yParity) : yParity),
    quantity("r", r),
    quantity("s", s),
  ]);
};

/**
 * The bytes of a transaction. Without a signature they are what is hashed to
 * be signed. With one they are what is broadcast, and their hash is the one
 * the transaction is known by.
 *
 * Written as plain steps rather than `Result.gen`: a signer runs it twice per
 * transaction, and it stops at the first field that fails all the same.
 */
export const encode = (
  transaction: Unsigned,
  signature?: Signature,
): Result.Result<Uint8Array, TransactionError> => {
  const type = typeOf(transaction);
  if (Result.isFailure(type)) return Result.fail(type.failure);
  const problem = problemOf(type.success, transaction);
  if (problem !== undefined) return invalid(problem);
  const { envelope, fields } = layouts[type.success];
  const items: Array<Rlp.Item> = [];
  for (const field of fields) {
    const each = item(transaction, field);
    if (Result.isFailure(each)) return Result.fail(each.failure);
    items.push(each.success);
  }
  const end = ending(type.success, transaction, signature);
  if (Result.isFailure(end)) return Result.fail(end.failure);
  items.push(...end.success);
  return Result.succeed(Rlp.encode(items, envelope));
};

/** What is signed: the hash of the transaction serialised without a signature. */
export const digest = (transaction: Unsigned): Result.Result<Hash.Hash, TransactionError> =>
  Result.map(encode(transaction), Hash.keccak256);
