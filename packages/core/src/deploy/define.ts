/** A contract to deploy, from its bytecode and what its constructor declares. */
import { Predicate, Result } from "effect";
import { refused } from "../abi/types/make.ts";
import type * as Call from "../call/Call.ts";
import type * as Fn from "../contract/Fn.ts";
import { Data as Bound, Write } from "../contract/internal/bound.ts";
import { define } from "../contract/internal/define.ts";
import { type Definition, nothing, type Outputs } from "../contract/internal/function.ts";
import { signatureOf } from "../contract/internal/signature.ts";
import type * as Hex from "../primitives/Hex.ts";

/** Whether a constructor takes ether. */
export type Payability = "payable" | "nonpayable";

/**
 * A contract to deploy: its bytecode and its constructor. Called with the constructor's arguments,
 * it gives a call: `deployVault(token, cap).pipe(Tx.send)`. `E` is the errors it reverts with, `F`
 * what its types of your own fail with (`Abi.mapOrFail`).
 */
export interface Deploy<
  Args extends ReadonlyArray<unknown>,
  E,
  M extends Payability = "nonpayable",
  F = never,
> {
  (...args: Args): Call.Creation<E, M, F>;
  /** The code that runs once, on the deployment. The arguments are put after it. */
  readonly bytecode: string;
  /** `constructor(address,uint256)` */
  readonly signature: string;
  readonly mutability: M;
}

/** What a constructor declares: its inputs, its errors, and whether it takes ether. */
export interface Constructor extends Pick<Definition, "inputs" | "errors"> {
  readonly mutability: Fn.Mutability;
}

/** The constructor of a contract that writes none: it takes nothing. */
export const none: Constructor = { inputs: [], errors: [], mutability: "nonpayable" };

/** One that cannot be read: every use of it fails with `reason`. */
export const failing = (reason: string): Constructor => ({ ...none, inputs: [refused(reason)] });

/** Why a text is no bytecode, when it is none. */
const reasonOf = (bytecode: unknown): string | undefined => {
  if (!Predicate.isString(bytecode)) {
    return Predicate.hasProperty(bytecode, "object")
      ? "The bytecode is a string of hex: a compiler gives an object, and the string is its `object`"
      : "The bytecode is a string of hex";
  }
  if (/^\s|\s$/.test(bytecode)) {
    return "The bytecode has a space or a line break at one end: trim it";
  }
  if (!bytecode.startsWith("0x")) return "The bytecode starts with 0x: solc writes it without";
  if (bytecode === "0x") {
    return "The bytecode is empty: an interface or an abstract contract has none to deploy";
  }
  const at = bytecode.slice(2).search(/[^0-9a-f]/i);
  if (at !== -1) {
    const where = `at byte ${Math.floor(at / 2)}`;
    return bytecode[at + 2] === "_"
      ? `The bytecode has a library to link ${where}: the compiler puts its address there`
      : `The bytecode is not hex ${where}`;
  }
  return bytecode.length % 2 === 0 ? undefined : "The bytecode is not whole bytes of hex";
};

/** What a deployment returns, run as a call: the code the contract is left with. */
const code: Outputs = { ...nothing, decode: Result.succeed };

/**
 * The function a constructor is: what it is called by is not four bytes, it is the bytecode, and
 * its arguments follow as those of any function. So a deployment is encoded, read, planned and
 * simulated as a call is.
 */
export const functionOf = (
  start: string,
  mutability: Fn.Mutability,
  definition: Pick<Definition, "inputs" | "errors" | "outputs">,
): Fn.Any =>
  define(mutability, "constructor", {
    ...definition,
    known: { text: signatureOf("constructor", definition.inputs), selector: start as Hex.Hex },
  });

export const deployOf = (
  bytecode: string,
  constructor: Constructor,
): Deploy<any, any, any, any> => {
  const reason = reasonOf(bytecode);
  const { inputs, errors } = reason === undefined ? constructor : failing(reason);
  const mutability = constructor.mutability === "payable" ? "payable" : "nonpayable";
  const fn = functionOf(bytecode, mutability, { inputs, errors, outputs: code });
  return Object.assign(
    (...args: ReadonlyArray<unknown>) =>
      new Write(undefined, Object.assign(new Bound(fn, args), { bytecode }), undefined) as never,
    { bytecode, signature: fn.signature, mutability } as const,
  );
};
