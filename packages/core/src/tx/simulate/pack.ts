/**
 * What `contracts/Executor.sol` and `contracts/Reader.sol` read and write, as bytes.
 *
 * ```text
 * in    [to (20) | value (32) | length (4) | data]*
 * out   [success (1) | gas used (8) | length (4) | return data]*
 * ```
 *
 * The executor stops after the first failure. For the reader, `value` is the most gas a read may
 * use.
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

/** The calls as the executor reads them, and the reads as the reader does. */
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
 * Outcomes one after the other. `undefined` for bytes that are not that, which is what comes back
 * when the code placed by a state override did not run: a node that ignored the override answers
 * with what the code that is there returns.
 */
export const unpackAll = (data: Hex.Hex): ReadonlyArray<Unpacked> | undefined => {
  const outcomes: Array<Unpacked> = [];
  for (let at = 2; at < data.length;) {
    const head = data.slice(at, at + HEAD);
    const flag = head.slice(0, 2);
    const end = at + HEAD + Number.parseInt(head.slice(18), 16) * 2;
    // a flag is 0 or 1, and the data is all there
    if (head.length < HEAD || (flag !== "00" && flag !== "01") || end > data.length) {
      return undefined;
    }
    outcomes.push({
      success: flag === "01",
      gasUsed: BigInt(`0x${head.slice(2, 18)}`),
      data: `0x${data.slice(at + HEAD, end)}`,
    });
    at = end;
  }
  return outcomes;
};

/**
 * What the executor returned for `count` calls: an outcome per call, or fewer when the last one
 * failed, since nothing runs after a failure. `undefined` when the executor did not run.
 */
export const unpack = (data: Hex.Hex, count: number): ReadonlyArray<Unpacked> | undefined => {
  const outcomes = unpackAll(data);
  if (outcomes === undefined) return undefined;
  const failed = outcomes.findIndex(({ success }) => !success);
  const whole =
    failed === -1
      ? outcomes.length === count
      : failed === outcomes.length - 1 && outcomes.length <= count;
  return whole ? outcomes : undefined;
};
