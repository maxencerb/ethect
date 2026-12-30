/**
 * How the accounts of EIP-7702 are told to run several calls as one, and what they give when one
 * of them reverts. Both sides are here, by the function that is called:
 *
 * | The account is called with          | A call that reverts gives                            |
 * | ----------------------------------- | ---------------------------------------------------- |
 * | `executeBatch((…)[])`               | `ExecuteError(uint256 index, bytes data)`            |
 * | `execute(bytes32, bytes)`, ERC-7821 | its own data, or `CallFailed(bytes data)` in Calibur |
 * | `execute(((…)[], bool))`, Calibur's | `CallFailed(bytes data)`                             |
 * | anything else                       | what it gives is left as it is                       |
 *
 * The third is how Rainbow calls the accounts it upgrades: ethect reads it and does not write it.
 * Written and read by hand: these are the only shapes, and every program that waits for a
 * transaction ships what reads them.
 */
import { Effect } from "effect";
import type * as Call from "../call/Call.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { abiError } from "../internal/abiError.ts";
import { word } from "../internal/integer.ts";
import { unwritable } from "../internal/unwritable.ts";
import * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type { Delegate, Execution } from "./Delegation.ts";

/** `executeBatch((address target, uint256 value, bytes data)[])`, of `Simple7702Account`. */
export const EXECUTE_BATCH = "0x34fcd5be";
/** `execute(bytes32 mode, bytes executionData)`, of ERC-7821. */
const EXECUTE = "0xe9ae5c53";
/** The mode of ERC-7821 for calls that all succeed or all fail. */
const TOGETHER = "01".padEnd(64, "0");
/**
 * What a contract of ERC-7821 is asked before it is sent a batch: `supportsExecutionMode(bytes32)`.
 */
export const SUPPORTS = { function: EXECUTE, data: `0xd03c7914${TOGETHER}` } as const;
/** `true`, as a contract answers it. */
export const YES = `0x${"1".padStart(64, "0")}`;
/**
 * `execute(((address to, uint256 value, bytes data)[] calls, bool revertOnFailure))`, of Calibur.
 */
const EXECUTE_CALIBUR = "0x99e1d016";
/** `ExecuteError(uint256 index, bytes error)`. */
const EXECUTE_ERROR = "0x5a154675";
/** `CallFailed(bytes reason)`. */
const CALL_FAILED = "0xa5fa8d2b";

/** The digits of a word. */
const WORD = 64;

/** The digits of bytes, with the zeros that fill their last word. */
const padded = (digits: string): string =>
  digits.padEnd(Math.ceil(digits.length / WORD) * WORD, "0");

/** `(address, uint256, bytes)[]` as the only argument of a function: where it starts, then it. */
const list = (calls: ReadonlyArray<Call.Encoded>): string => {
  const items = calls.map(({ to = "0x", value, data }) => {
    const digits = data.slice(2);
    const head = `${to.slice(2).padStart(WORD, "0")}${word(value)}${word(96)}`;
    return `${head}${word(digits.length / 2)}${padded(digits)}`;
  });
  let at = items.length * 32;
  const offsets = items.map((item) => {
    const offset = word(at);
    at += item.length / 2;
    return offset;
  });
  return `${word(32)}${word(items.length)}${offsets.join("")}${items.join("")}`;
};

/** The first call that is not run as it is written, and why. */
const misread = (
  calls: ReadonlyArray<Call.Encoded>,
  isItself: boolean,
): Effect.Effect<never, AbiError> | undefined => {
  for (const [index, call] of calls.entries()) {
    const why = !call.to
      ? "deploys a contract, and an account that runs a batch creates none"
      : isItself && call.to === Address.zero
        ? "is to the zero address, and an account of ERC-7821 reads that as a call to itself"
        : unwritable(call);
    if (why !== undefined) {
      return Effect.fail(abiError("InvalidValue", `calls[${index}] ${why}`));
    }
  }
  return undefined;
};

type Written = Effect.Effect<Hex.Hex, AbiError>;

/** A batch for `Simple7702Account`. */
export const executeBatch = (calls: ReadonlyArray<Call.Encoded>): Written =>
  misread(calls, false) ?? Effect.sync(() => `${EXECUTE_BATCH}${list(calls)}` as const);

/** A batch for an account of ERC-7821, all or nothing. */
export const execute = (calls: ReadonlyArray<Call.Encoded>): Written =>
  misread(calls, true) ??
  Effect.sync(() => {
    const data = list(calls);
    return `${EXECUTE}${TOGETHER}${word(64)}${word(data.length / 2)}${data}` as const;
  });

/**
 * What `encode` of a delegate gives. Fewer than 4 bytes name no function: an account takes them as
 * a payment, and the batch would succeed with none of its calls run.
 */
export const encoded = (
  { address, encode }: Delegate,
  calls: ReadonlyArray<Execution>,
): Effect.Effect<Hex.Hex, AbiError> =>
  Effect.flatMap(encode(calls), (data) =>
    data.length < 10
      ? Effect.fail(
          abiError(
            "InvalidValue",
            `\`encode\` of the delegate ${address} gave ${data}, which calls no function: the calls would not run`,
          ),
        )
      : Effect.succeed(data),
  );

/**
 * The word at `index` of what follows a selector, as a number. `undefined` for one too large to be
 * an index.
 */
const numberAt = (data: Hex.Hex, index: number): number | undefined => {
  const start = 10 + index * WORD;
  const digits = data.slice(start, start + WORD);
  const value = digits.length === WORD ? Number.parseInt(digits, 16) : Number.NaN;
  return Number.isSafeInteger(value) ? value : undefined;
};

/** The bytes the argument at `index` holds, when they are where the compiler writes them. */
const bytesAt = (data: Hex.Hex, index: number): Hex.Hex | undefined => {
  const offset = (index + 1) * 32;
  const length = numberAt(data, index + 1);
  if (numberAt(data, index) !== offset || length === undefined) return undefined;
  const start = 10 + offset * 2 + WORD;
  const digits = data.slice(start, start + length * 2);
  return digits.length === length * 2 ? `0x${digits}` : undefined;
};

/** Whether an account is called with a batch, by the function that is named. */
export const isBatch = (data: Hex.Hex): boolean =>
  [EXECUTE_BATCH, EXECUTE, EXECUTE_CALIBUR].some((name) => data.startsWith(name));

/** What is known of the call that reverted: its index when the account says it, and its data. */
export interface Opened {
  readonly call?: number;
  readonly data: Hex.Hex;
}

/**
 * What the call that reverted gave, out of what the account that ran the batch gave. `input` is
 * what the account was called with: it says which account it is, since any contract that is
 * called may revert with an error of the same name. It is opened once: what is inside is the
 * call's own.
 */
export const opened = (input: Hex.Hex, data: Hex.Hex): Opened => {
  if (input.startsWith(EXECUTE_BATCH) && data.startsWith(EXECUTE_ERROR)) {
    const [call, inner] = [numberAt(data, 0), bytesAt(data, 1)];
    if (call !== undefined && inner !== undefined) return { call, data: inner };
  }
  const executes = input.startsWith(EXECUTE) || input.startsWith(EXECUTE_CALIBUR);
  if (executes && data.startsWith(CALL_FAILED)) {
    const inner = bytesAt(data, 0);
    if (inner !== undefined) return { data: inner };
  }
  return { data };
};
