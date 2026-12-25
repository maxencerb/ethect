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
 *           which is paid only when the base fee doubles. Under a limit that is in the way, the cap is
 *           the greatest that ends so and is not above it: a mark is never left out for a limit
 * kept      by `Tx.speedUp`, when it picks the fees: the payment is the same one     tx/replace/raise.ts
 * read      of what took the nonce of a payment under a key                                tx/once.ts
 * ```
 *
 * A payment is stored, and may be read by a later version: how a mark is made does not change.
 */
import { Context } from "effect";
import * as Hash from "../primitives/Hash.ts";
import { smaller } from "./bigint.ts";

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

/**
 * Fees with a mark, and a cap that is not above the `limit`. Where gas is free they are left as they
 * are, and so is a `gasPrice`. Whoever gives a limit has seen that it has room for a mark.
 */
export const write = <A extends Fees>(mark: bigint, fees: A, limit?: bigint): A => {
  const { maxFeePerGas: cap, maxPriorityFeePerGas: tip } = fees;
  if (!cap || tip === undefined) return fees;
  let maxPriorityFeePerGas = ending(tip, mark, TIP);
  let maxFeePerGas = ending(cap + maxPriorityFeePerGas - tip, beside(mark), CAP);
  if (limit !== undefined && maxFeePerGas > limit) {
    maxFeePerGas = ending(limit - CAP + 1n, beside(mark), CAP);
    const most = ending(maxFeePerGas - TIP + 1n, mark, TIP);
    maxPriorityFeePerGas = smaller(maxPriorityFeePerGas, most);
  }
  return { ...fees, maxFeePerGas, maxPriorityFeePerGas };
};

/** What writes the mark of one key, as {@link write} does. */
export type Marks = <A extends Fees>(fees: A, limit?: bigint) => A;

/** How the signers of this library mark the fees they pick. Only `Tx.sendOnce` sets it. */
export const Marking: Context.Reference<Marks | undefined> = Context.Reference<Marks | undefined>(
  "@ethect/core/Tx/Marking",
  { defaultValue: () => undefined },
);
