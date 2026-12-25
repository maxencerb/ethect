/**
 * Which call a failure is of. It is held beside the failure and not on it, so the failure keeps
 * its fields, and a frozen one has a call too. The message says it:
 * `symbol() at 0x… reverted without data`.
 */
import { Predicate } from "effect";
import type * as Hex from "../../primitives/Hex.ts";
import type { Any } from "./call.ts";
import { inLine, shown } from "./text.ts";

const calls = new WeakMap<object, Any>();

/** The call a failure is of, when one is known. */
export const callOf = (error: unknown): Any | undefined =>
  Predicate.isObject(error) ? calls.get(error) : undefined;

/** The function called, or the selector of raw bytes, `0x` where there are none. */
export const nameOf = ({ data = "0x" }: Any): string =>
  typeof data === "string" ? data.slice(0, 10) : data.fn.name;

/** The most a message shows of one argument: a hash is shown whole. */
const LONGEST = 66;

/** The most it shows of what a contract gave: a selector and sixteen words, `0x` before them. */
const GIVEN = 1034;

/** A value inside a message, a long one cut, and never in the middle of a character. */
const brief = (value: unknown, longest = LONGEST): string => {
  const text = shown(value, longest);
  if (text.length <= longest) return text;
  return `${text.slice(0, longest - 1).replace(/[\ud800-\udbff]$/, "")}…`;
};

/** A field of an error inside its message. The contract chose its length: a long one is cut. */
export const field = (value: unknown): string => brief(value, GIVEN);

/** `transfer(0x…, 5)`: the function with its arguments, a long one cut. */
const called = (call: Any): string =>
  typeof call.data === "object"
    ? `${call.data.fn.name}(${call.data.args.map((arg) => brief(arg)).join(", ")})`
    : shown(nameOf(call));

/** `transfer(0x…, 5) at 0x…`: a call, inside a sentence. */
export const inWords = (call: Any): string => {
  if (call.to === undefined) return "a deployment";
  const to = brief(call.to);
  return nameOf(call) === "0x" ? `a call without data to ${to}` : `${called(call)} at ${to}`;
};

/** `at symbol() (0x…)`: a call, as a line of a stack. */
const asFrame = (call: Any): string =>
  `    at ${call.to === undefined ? "a deployment" : `${called(call)} (${brief(call.to)})`}`;

/**
 * The stack of a failure whose call is known: the call, in place of the frames of the library,
 * which are the same whichever call failed. Written when it is read: a failure that is caught
 * costs nothing more.
 */
const stack: PropertyDescriptor & ThisType<Error & { readonly _tag: string }> = {
  configurable: true,
  get() {
    const { _tag, message } = this;
    // an `AbiError` says where in the value, on a line of its own; other words can be a contract's
    return `${_tag}: ${_tag === "AbiError" ? message : inLine(message)}\n${asFrame(callOf(this)!)}`;
  },
  set(value: unknown) {
    Reflect.defineProperty(this, "stack", { value, configurable: true, writable: true });
  },
};

/**
 * Says of which call a failure is. The first call said is kept. `ownStack` is for an error with a
 * field of that name.
 */
export const hold = (error: object, call: Any, ownStack: boolean): void => {
  if (calls.has(error)) return;
  calls.set(error, call);
  // a class of the program's own may freeze its instances: they keep the stack they have
  if (!ownStack) Reflect.defineProperty(error, "stack", stack);
};

/** Revert data nothing reads, as it follows "reverted" in a sentence. Long data is cut. */
export const unread = (data: Hex.Hex): string =>
  data === "0x" ? "without data" : `with data no declared error matches: ${brief(data, GIVEN)}`;

/** A contract is made by a call to nobody, or by the factory, which is given the bytecode too. */
export const isDeployment = ({ to, data }: Any): boolean =>
  to === undefined || (typeof data === "object" && "bytecode" in data);

/**
 * The first thing to look at when a call reverted with no data. A contract gives none for a
 * function it does not have, for ether its constructor does not take, and when its runtime
 * bytecode is deployed in place of the creation one. Nothing for a call without data.
 */
export const hint = (call: Any | undefined): string => {
  if (call === undefined) return "";
  if (isDeployment(call)) {
    const ether = (call.value ?? 0n) > 0n ? ", and does the constructor take ether" : "";
    return `: is it the creation bytecode${ether}?`;
  }
  return nameOf(call) === "0x" ? "" : ": there may be no such function there";
};

/** What a revert says of itself when the call is not known, else the call and how it reverted. */
export const said = (error: unknown, alone: string, how = `: ${alone}`): string => {
  const call = callOf(error);
  return call === undefined ? alone : `${inWords(call)} reverted${how}`;
};
