/**
 * What a transaction does, as one hash: its fees, its gas and its nonce are left out. Two
 * transactions of an account with the same one do the same thing.
 *
 * The signer that signs here writes it in a pending, and a wait compares it with the transaction
 * that took a nonce. A pending is stored, and may be read by a later version: a hash that is
 * computed another way would say that a transaction sent twice was replaced. So what is hashed
 * does not change. What a new type of transaction adds goes at the end, and only when it is there.
 */
import type * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Authorization from "../rpc/shapes/chain/Authorization.ts";

/** What a transaction carries. One that deploys has no target. */
export interface Carried {
  readonly to?: Address.Address | undefined;
  readonly data: Hex.Hex;
  readonly value: bigint;
  readonly blobVersionedHashes?: ReadonlyArray<Hash.Hash> | undefined;
  readonly authorizationList?: Authorization.List | undefined;
}

/** A quantity as the number JSON has for it. One it has none for is written as text. */
const written = (value: bigint): number | string =>
  value <= Number.MAX_SAFE_INTEGER ? Number(value) : value.toString();

/**
 * What a cancellation does: nothing, to the account itself. It is what a wallet sends to take a
 * nonce, and how a wait knows that one was mined.
 */
export const empty = (account: Address.Address) =>
  ({ to: account, data: "0x", value: 0n }) as const;

/** The hash of what a transaction carries. Hex is read in either case. */
export const contentOf = ({
  to,
  data,
  value,
  blobVersionedHashes = [],
  authorizationList = [],
}: Carried): Hash.Hash => {
  const authorizations = authorizationList.map(({ chainId, address, nonce, yParity, r, s }) => [
    written(chainId),
    address,
    written(nonce),
    yParity,
    // some nodes write them with their leading zeros, and others without. The digits are the node's
    // own: none are read as a number
    ...[r, s].map((half) => half.toLowerCase().replace(/^0x0*(?=.)/, "")),
  ]);
  return Hash.keccak256Utf8(
    JSON.stringify([
      to ?? null,
      data,
      value.toString(),
      ...(blobVersionedHashes.length + authorizations.length > 0 ? [blobVersionedHashes] : []),
      ...(authorizations.length > 0 ? [authorizations] : []),
    ]).toLowerCase(),
  );
};
