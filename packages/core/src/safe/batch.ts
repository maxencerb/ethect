/**
 * Several calls as the one call a Safe transaction holds, and back.
 *
 * ```text
 * a Safe transaction   to: MultiSendCallOnly, operation: delegatecall: its code runs as the Safe
 *                      data: multiSend(bytes)
 * the bytes            each call: operation (1) ‖ to (20) ‖ value (32) ‖ length (32) ‖ data
 * ```
 *
 * A batch is read back only from a contract Safe published and from bytes that are written as
 * they are here. A delegatecall to anything else is one call, shown as what it is: that code
 * could do anything as the Safe, whatever its data looks like.
 */
import type * as Address from "../primitives/Address.ts";
import * as Addresses from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import { multiSend, multiSendCallOnly } from "./deployments.ts";
import type * as Safe from "./Safe.ts";

/** `multiSend(bytes)`, and where its bytes start. */
const HEAD = `0x8d80ff0a${"20".padStart(64, "0")}`;

const word = (value: bigint | number) => value.toString(16).padStart(64, "0");

/** The digits of one call: its operation, where it goes, what it sends, its data. */
const written = ({ operation, to, value, data }: Safe.Action) =>
  `${operation === "delegatecall" ? "01" : "00"}${to.slice(2)}${word(value)}${word((data.length - 2) / 2)}${data.slice(2)}`;

/** The calldata that runs the calls: `multiSend` of a MultiSend. */
export const encode = (calls: ReadonlyArray<Safe.Action>): Hex.Hex => {
  const digits = calls.map(written).join("");
  return `${HEAD}${word(digits.length / 2)}${digits.padEnd(Math.ceil(digits.length / 64) * 64, "0")}` as Hex.Hex;
};

/** The digits of a call before its data: its operation, its address and two words. */
const FIXED = 2 + 40 + 64 + 64;

/** The calls in the digits of a batch, or `undefined` when they are none. */
const callsIn = (digits: string): ReadonlyArray<Safe.Action> | undefined => {
  const calls: Array<Safe.Action> = [];
  for (let at = 0; at < digits.length;) {
    const operation = digits.slice(at, at + 2);
    const start = at + FIXED;
    if (start > digits.length || (operation !== "00" && operation !== "01")) return undefined;
    const length = Number(BigInt(`0x${digits.slice(start - 64, start)}`)) * 2;
    if (start + length > digits.length) return undefined;
    calls.push({
      operation: operation === "01" ? "delegatecall" : "call",
      to: `0x${digits.slice(at + 2, at + 42)}` as Address.Address,
      value: BigInt(`0x${digits.slice(at + 42, at + 106)}`),
      data: `0x${digits.slice(start, start + length)}`,
    });
    at = start + length;
  }
  return calls;
};

/** The calls of a batch, or `undefined` when the data is no batch as `encode` writes one. */
const decode = (data: Hex.Hex): ReadonlyArray<Safe.Action> | undefined => {
  const start = HEAD.length + 64;
  if (!data.startsWith(HEAD) || data.length < start) return undefined;
  const length = Number(BigInt(`0x${data.slice(HEAD.length, start)}`)) * 2;
  if (start + length > data.length) return undefined;
  const calls = callsIn(data.slice(start, start + length));
  // the bytes are read one way here and another on chain: only what reads the same is a batch
  return calls !== undefined && encode(calls) === data ? calls : undefined;
};

/** Whether an address is one of a contract that Safe published. */
const isOne = (published: typeof multiSend, to: Address.Address) =>
  Object.values(published).some((addresses) => addresses.includes(to));

/** Whether an address of zero in a batch is the Safe itself: from 1.5.0. */
const zeroIsSafe = (to: Address.Address) =>
  [multiSend, multiSendCallOnly].some((published) => published["1.5.0"].includes(to));

/** Whether a transaction is run by a contract Safe published for several calls. */
export const isBatch = ({ operation, to }: Safe.Action): boolean =>
  operation === "delegatecall" && (isOne(multiSendCallOnly, to) || isOne(multiSend, to));

/** What a transaction of a Safe does: the one call it is, or each call of a batch. */
export const callsOf = (
  safe: Address.Address,
  { to, value, data, operation }: Safe.Action,
): ReadonlyArray<Safe.Action> => {
  const itself: ReadonlyArray<Safe.Action> = [{ to, value, data, operation }];
  if (!isBatch({ to, value, data, operation })) return itself;
  const calls = decode(data);
  if (calls === undefined) return itself;
  // a delegatecall reverts where only calls are run: such a batch is shown as it is
  const onlyCalls = isOne(multiSendCallOnly, to);
  if (onlyCalls && calls.some((call) => call.operation === "delegatecall")) return itself;
  return zeroIsSafe(to)
    ? calls.map((call) => (call.to === Addresses.zero ? { ...call, to: safe } : call))
    : calls;
};
