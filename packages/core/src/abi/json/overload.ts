/** Several functions under the name they share: one function that takes each of their argument lists. */
import { Predicate, Schema } from "effect";
import type * as Fn from "../../contract/Fn.ts";
import { TypeId } from "../../contract/internal/function.ts";
import type * as Address from "../../primitives/Address.ts";
import type { Overloaded } from "./types.ts";

/** A function, with what says of arguments whether it takes that many, and whether each is a value of its type. */
interface Candidate {
  readonly fn: Fn.Any;
  readonly count: (args: ReadonlyArray<unknown>) => boolean;
  readonly types: (args: ReadonlyArray<unknown>) => boolean;
}

/** What may follow the arguments of a payable function: `{ value }`, or nothing. */
const isPayment = (value: unknown): boolean => value === undefined || Predicate.isObject(value);

/** What a function takes: its inputs, and after them a payment when it is payable. */
const candidate = (fn: Fn.Any): Candidate => {
  const { inputs } = fn[TypeId];
  const paid = fn.mutability === "payable" ? 1 : 0;
  // built when two functions take as many arguments, which is not often
  let tests: ReadonlyArray<(value: unknown) => boolean> | undefined;
  return {
    fn,
    count: (args) => args.length >= inputs.length && args.length <= inputs.length + paid,
    types: (args) => {
      tests ??= inputs.map((type) => Schema.is(type));
      return tests.every((test, index) => test(args[index])) && isPayment(args[inputs.length]);
    },
  };
};

/**
 * The function that stands for `variants` under their name. The one called is
 * chosen by the number of arguments, then by their types among those that
 * take as many: the first whose types they fit. Arguments that fit none still
 * build a call, of the first function that takes as many: encoding it fails.
 */
export const overload = (
  name: string,
  variants: ReadonlyArray<Fn.Any>,
): Overloaded<string, Fn.Any> => {
  const candidates = variants.map(candidate);
  const chosen = (args: ReadonlyArray<unknown>): Fn.Any => {
    const sized = candidates.filter(({ count }) => count(args));
    const fitting = sized.length > 1 ? sized.find(({ types }) => types(args)) : undefined;
    return (fitting ?? sized[0] ?? candidates[0]!).fn;
  };
  return {
    name,
    at:
      (to: Address.Address) =>
      (...args: ReadonlyArray<unknown>) =>
        chosen(args).at(to)(...args),
  };
};
