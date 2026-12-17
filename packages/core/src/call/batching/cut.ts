/** A group cut in pieces: what one `eth_call` carries is bounded, in calls, bytes and gas. */
import * as Hex from "../../primitives/Hex.ts";
import type { Request } from "../Reader.ts";

/** How much one `eth_call` of an aggregate carries at most. */
export interface Limits {
  readonly maxCalls: number;
  /** Of calldata, as `aggregate3` encodes its calls. */
  readonly maxBytes: number;
  /**
   * Of gas, as the functions of the calls say it: a call that says none, or a weight that is no
   * positive number, counts 0.
   */
  readonly maxGas: bigint;
}

/**
 * The bytes a call takes in the calldata of `aggregate3`: five words (where it
 * starts, its target, that it may fail, where its calldata starts and how long
 * it is), then its calldata in whole words.
 */
const sizeOf = ({ data }: Request): number => 160 + Math.ceil(Hex.size(data) / 32) * 32;

/**
 * The requests in pieces that each fit the limits, in order. A call larger
 * than `maxBytes`, or heavier than `maxGas`, is a piece alone.
 */
export const cut = (
  requests: ReadonlyArray<Request>,
  { maxCalls, maxBytes, maxGas }: Limits,
): ReadonlyArray<ReadonlyArray<Request>> => {
  const pieces: Array<Array<Request>> = [];
  let piece: Array<Request> | undefined;
  let bytes = 0;
  let gas = 0n;
  for (const request of requests) {
    const size = sizeOf(request);
    // a weight that is no positive number counts for nothing
    const weight = request.weight! > 0n ? request.weight! : 0n;
    // what a piece holds, counted as the call is tried in it: reset when it starts another
    if (
      piece === undefined ||
      piece.length >= maxCalls ||
      (bytes += size) > maxBytes ||
      (gas += weight) > maxGas
    ) {
      pieces.push((piece = [request]));
      bytes = size;
      gas = weight;
    } else piece.push(request);
  }
  return pieces;
};
