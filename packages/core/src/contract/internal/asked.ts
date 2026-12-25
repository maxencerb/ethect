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

/** A long text cut, and never in the middle of a character. */
const cut = (text: string, longest: number): string =>
  text.length <= longest ? text : `${text.slice(0, longest - 1).replace(/[\ud800-\udbff]$/, "")}…`;

/** A value inside a message, a long one cut. */
const brief = (value: unknown, longest = LONGEST): string => cut(shown(value, longest), longest);

/** Words of a contract, or of a node that repeats them, inside another text: on its line, and cut. */
export const words = (text: string): string => cut(inLine(text.slice(0, GIVEN + 1)), GIVEN);

/**
 * The message of an error inside another text. One that is a field of the error, as that of a
 * `Revert.Reason`, is what the contract wrote: it is cut here, and whole in the error.
 */
export const messageIn = (error: { readonly message: string }): string =>
  Object.hasOwn(error, "message") ? words(error.message) : inLine(error.message);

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

/** How many calls ran in one `eth_call` with the one that reverted. */
const multicalls = new WeakMap<object, number>();

/** Says of a revert that it came back from a multicall of `count` calls. */
export const amongCalls = <E extends object>(revert: E, count: number | undefined): E => {
  if (count !== undefined) multicalls.set(revert, count);
  return revert;
};

/** The calls of the multicall a revert came back from, when it came from one. */
export const callsBeside = (revert: object): number | undefined => multicalls.get(revert);

/** A contract is made by a call to nobody, or by the factory, which is given the bytecode too. */
const isDeployment = ({ to, data }: Any): boolean =>
  to === undefined || (typeof data === "object" && "bytecode" in data);

/**
 * What to look at first when a call reverted with no data, as it follows "without data": of a
 * read, a send, a simulation and a deployment. A contract gives no data for a function it does not
 * have, nor for ether its constructor does not take. In a multicall, a call that had no gas left
 * and one that met an invalid opcode give none either, where the node says so of one alone.
 */
export const hint = (error: object): string => {
  const call = callOf(error);
  if (call === undefined) return "";
  if (isDeployment(call)) {
    const ether = (call.value ?? 0n) > 0n ? ", and does the constructor take ether" : "";
    return `: is it the creation bytecode${ether}?`;
  }
  const isNamed = nameOf(call) !== "0x";
  const count = callsBeside(error);
  if (count === undefined) {
    if (!isNamed) return "";
    // An old token refuses a transfer with a bare `require`. Asked here, and not of `bound.ts`:
    // a program that only reads the chain ships none of it.
    const isWrite = typeof call.data === "object" && call.data.fn.mutability.endsWith("payable");
    return `: there may be no such function there${isWrite ? ", or it refuses without saying why" : ""}`;
  }
  const gas = "run out of gas beside the others (read it alone with `Call.unbatched`)";
  const why = isNamed
    ? `there may be no such function there, or it has ${gas}`
    : `it may have ${gas}`;
  return `, in a multicall of ${count}: ${why}`;
};

/** What a revert says of itself when the call is not known, else the call and how it reverted. */
export const said = (error: unknown, alone: string, how = `: ${alone}`): string => {
  const call = callOf(error);
  return call === undefined ? alone : `${inWords(call)} reverted${how}`;
};
