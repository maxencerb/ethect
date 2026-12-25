/**
 * Which key of `Tx.sendOnce` a transaction or an operation is of, as the last digits of its fees.
 *
 * Two payments of the same amount to the same person take the same nonce when the first one was signed
 * and never left. With the same fees they are one transaction, byte for byte. With other fees, the one
 * that is mined looks like the other one, sped up. So the fees say which one it is:
 *
 * ```text
 * maxPriorityFeePerGas   ends with 2 bytes of the hash of the key
 * maxFeePerGas           ends with 3 bytes that follow from those two. In other fees they match once in
 *                        16 million: so it is known that there is a mark
 *
 * written   when the library picks both fees. Each is the least that ends so and is not below what was
 *           picked: 65,535 wei more for a unit of gas at the most, and 0.017 gwei more in the cap,
 *           which is paid only when the base fee doubles
 * kept      by `Tx.speedUp`, when it picks the fees: the payment is the same one     tx/replace/raise.ts
 * read      of what took the nonce of a payment under a key                                tx/once.ts
 * ```
 *
 * A payment is stored, and may be read by a later version: how a mark is made does not change.
 */
import { Context, Effect } from "effect";
import * as Hash from "../primitives/Hash.ts";

/** The fees of a transaction, or of an operation. */
interface Fees {
  readonly gasPrice?: bigint | undefined;
  readonly maxFeePerGas?: bigint | undefined;
  readonly maxPriorityFeePerGas?: bigint | undefined;
}

const TIP = 1n << 16n;
const CAP = 1n << 24n;

const hashOf = (text: string): bigint => BigInt(Hash.keccak256Utf8(text));

/** The mark of a key. */
export const of = (key: string): bigint => hashOf(key) % TIP;

/** What the cap ends with beside a mark. */
const beside = (mark: bigint): bigint => hashOf(`Tx.sendOnce ${mark}`) % CAP;

/** The least number that ends with `end`, and is not below `fee`. */
const ending = (fee: bigint, end: bigint, size: bigint): bigint =>
  fee + ((((end - fee) % size) + size) % size);

/** The mark in the fees of what was sent, if there is one. */
export const read = ({ maxFeePerGas, maxPriorityFeePerGas }: Fees): bigint | undefined => {
  if (maxFeePerGas === undefined || maxPriorityFeePerGas === undefined) return undefined;
  const mark = maxPriorityFeePerGas % TIP;
  return maxFeePerGas % CAP === beside(mark) ? mark : undefined;
};

/** Fees with a mark. Where gas is free they are left as they are, and so is a `gasPrice`. */
export const write = <A extends Fees>(mark: bigint, fees: A): A => {
  const { maxFeePerGas: cap, maxPriorityFeePerGas: tip } = fees;
  if (!cap || tip === undefined) return fees;
  const maxPriorityFeePerGas = ending(tip, mark, TIP);
  const maxFeePerGas = ending(cap + maxPriorityFeePerGas - tip, beside(mark), CAP);
  return { ...fees, maxFeePerGas, maxPriorityFeePerGas };
};

/** How the signers of this library mark the fees they pick. Only `Tx.sendOnce` sets it. */
export const Marking: Context.Reference<(<A extends Fees>(fees: A) => A) | undefined> =
  Context.Reference<(<A extends Fees>(fees: A) => A) | undefined>("@ethect/core/Tx/Marking", {
    defaultValue: () => undefined,
  });

/** The fees that were picked, marked when none of them was given. */
export const marked = <A extends Fees, E, R>(
  given: Fees,
  picked: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  given.maxFeePerGas !== undefined || given.maxPriorityFeePerGas !== undefined
    ? picked
    : Effect.flatMap(Marking, (mark) => (mark === undefined ? picked : Effect.map(picked, mark)));
