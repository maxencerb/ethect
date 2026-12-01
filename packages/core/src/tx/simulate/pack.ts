/**
 * What `contracts/Executor.sol` reads and writes, as bytes.
 *
 * ```text
 * in    [to (20) | value (32) | length (4) | data]*
 * out   [success (1) | gas used (8) | length (4) | return data]*      it stops after the first failure
 * ```
 */
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { Outcome } from "./outcome.ts";

/** One call the executor runs. It creates no contract: every call has a target. */
export interface Packed {
  readonly to: Address.Address;
  readonly data: Hex.Hex;
  readonly value: bigint;
}

/**
 * What the executor says of one call. The gas is what the call used after the
 * ones before it, which is no limit for it as a transaction of its own.
 */
export interface Unpacked extends Outcome {
  readonly gasUsed: bigint;
}

const padded = (value: bigint | number, bytes: number): string =>
  value.toString(16).padStart(bytes * 2, "0");

/** The calls as the executor reads them. */
export const pack = (calls: ReadonlyArray<Packed>): Hex.Hex =>
  `0x${calls
    .map(
      ({ to, value, data }) =>
        `${to.slice(2)}${padded(value, 32)}${padded(Hex.size(data), 4)}${data.slice(2)}`,
    )
    .join("")}`;

/** The hex digits of what comes before the data of an outcome: success, gas used, length. */
const HEAD = 26;

/**
 * What the executor returned for `count` calls: an outcome per call, or fewer
 * when the last one failed. `undefined` for bytes that are not that, which is
 * what comes back when the executor did not run: a node that ignored the
 * state override answers with what the sender's own code returns.
 */
export const unpack = (data: Hex.Hex, count: number): ReadonlyArray<Unpacked> | undefined => {
  const outcomes: Array<Unpacked> = [];
  let failed = false;
  for (let at = 2; at < data.length;) {
    const head = data.slice(at, at + HEAD);
    const flag = head.slice(0, 2);
    const end = at + HEAD + Number.parseInt(head.slice(18), 16) * 2;
    // nothing follows a failure, a flag is 0 or 1, and the data is all there
    if (failed || head.length < HEAD || (flag !== "00" && flag !== "01") || end > data.length) {
      return undefined;
    }
    failed = flag === "00";
    outcomes.push({
      success: !failed,
      gasUsed: BigInt(`0x${head.slice(2, 18)}`),
      data: `0x${data.slice(at + HEAD, end)}`,
    });
    at = end;
  }
  return outcomes.length === count || (failed && outcomes.length < count) ? outcomes : undefined;
};
