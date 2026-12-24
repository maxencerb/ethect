/**
 * The `v` of a legacy transaction: the parity of its signature, and the chain it was signed for.
 *
 * ```text
 * signed for a chain (EIP-155)   chainId * 2 + 35 + yParity
 * signed for none                27 + yParity
 * ```
 */
import type { Signature } from "../Signature.ts";

/** The `v` that says both. */
export const write = (chainId: bigint | undefined, yParity: Signature["yParity"]): bigint =>
  BigInt(yParity) + (chainId === undefined ? 27n : chainId * 2n + 35n);

/** What a `v` says, or `undefined` when it is none. */
export const read = (
  v: bigint,
): { readonly chainId: bigint | undefined; readonly yParity: Signature["yParity"] } | undefined => {
  const chainId = v >= 35n ? (v - 35n) / 2n : undefined;
  const parity = v - write(chainId, 0);
  return parity === 0n || parity === 1n ? { chainId, yParity: parity === 0n ? 0 : 1 } : undefined;
};
