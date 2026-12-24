/**
 * Which call a failure is of. It is kept on the failure, out of its fields, and its message
 * says it: `symbol() at 0x… reverted without data`.
 */
import { Predicate } from "effect";
import type * as Hex from "../../primitives/Hex.ts";
import type { Any } from "./call.ts";
import { shown } from "./text.ts";

/** The key under which a failure holds its call: no field of an error can be it. */
export const Key = "~@ethect/core/Call/Asked";

/** The call a failure is of, when one is known. */
export const callOf = (error: unknown): Any | undefined =>
  Predicate.hasProperty(error, Key) ? (error[Key] as Any) : undefined;

/** The function called, or the selector of raw bytes, `0x` where there are none. */
export const nameOf = ({ data = "0x" }: Any): string =>
  typeof data === "string" ? data.slice(0, 10) : data.fn.name;

/** The most a message shows of one argument: a hash is shown whole. */
const LONGEST = 66;

/** An argument inside a message, a long one cut. */
const brief = (arg: unknown): string => {
  const text = shown(arg, LONGEST);
  return text.length > LONGEST ? `${text.slice(0, LONGEST - 1)}…` : text;
};

/** `transfer(0x…, 5)`: the function with its arguments, a long one cut. */
const called = (call: Any): string =>
  typeof call.data === "object"
    ? `${call.data.fn.name}(${call.data.args.map(brief).join(", ")})`
    : nameOf(call);

/** `transfer(0x…, 5) at 0x…`: a call, inside a sentence. */
export const inWords = (call: Any): string => {
  if (call.to === undefined) return "a deployment";
  return nameOf(call) === "0x"
    ? `a call without data to ${call.to}`
    : `${called(call)} at ${call.to}`;
};

/** `at symbol() (0x…)`: a call, as a line of a stack. */
export const asFrame = (call: Any): string => `    at ${called(call)} (${call.to ?? "deployment"})`;

/** Revert data nothing reads, as it follows "reverted" in a sentence. */
export const unread = (data: Hex.Hex): string =>
  data === "0x" ? "without data" : `with data no declared error matches: ${data}`;

/** What a revert says of itself when the call is not known, else the call and how it reverted. */
export const said = (error: unknown, alone: string, how = `: ${alone}`): string => {
  const call = callOf(error);
  return call === undefined ? alone : `${inWords(call)} reverted${how}`;
};
