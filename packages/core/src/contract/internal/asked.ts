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

/** An argument inside a message, a long one cut, and never in the middle of a character. */
const brief = (arg: unknown): string => {
  const text = shown(arg, LONGEST);
  if (text.length <= LONGEST) return text;
  return `${text.slice(0, LONGEST - 1).replace(/[\ud800-\udbff]$/, "")}…`;
};

/** `transfer(0x…, 5)`: the function with its arguments, a long one cut. */
const called = (call: Any): string =>
  typeof call.data === "object"
    ? `${call.data.fn.name}(${call.data.args.map(brief).join(", ")})`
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

/** Revert data nothing reads, as it follows "reverted" in a sentence. */
export const unread = (data: Hex.Hex): string =>
  data === "0x" ? "without data" : `with data no declared error matches: ${data}`;

/** What a revert says of itself when the call is not known, else the call and how it reverted. */
export const said = (error: unknown, alone: string, how = `: ${alone}`): string => {
  const call = callOf(error);
  return call === undefined ? alone : `${inWords(call)} reverted${how}`;
};
