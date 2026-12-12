/** Several functions under the name they share: one function that takes each of their argument lists. */
import { Predicate } from "effect";
import { codecOf, isStop } from "../../abi/Type.ts";
import type { Overloaded } from "../Contract.ts";
import type * as Fn from "../Fn.ts";
import { TypeId as FnTypeId } from "./function.ts";

/** The key under which a name that several functions share holds how it is made again. */
export const TypeId = "~@ethect/core/Overloaded";

/**
 * A name that several functions share, made again of what `change` makes of
 * each of them. `Contract.extend` reads it: the functions of a contract that
 * is extended also revert with the errors of the other.
 */
export type Again = (change: (fn: Fn.Any) => Fn.Any) => Overloaded<string, Fn.Any>;

/** A function, with what says of arguments whether it takes that many, and whether each is a value of its type. */
interface Candidate {
  readonly fn: Fn.Any;
  readonly count: (args: ReadonlyArray<unknown>) => boolean;
  readonly types: (args: ReadonlyArray<unknown>) => boolean;
}

/** What a function takes: its inputs. */
const candidate = (fn: Fn.Any): Candidate => {
  const { inputs } = fn[FnTypeId];
  // built when two functions take as many arguments, which is not often
  let tests: ReadonlyArray<(value: unknown) => boolean> | undefined;
  return {
    fn,
    count: (args) => args.length === inputs.length,
    types: (args) => {
      tests ??= inputs.map((type) => (value: unknown) => {
        try {
          return !isStop(codecOf(type).toPlain(value));
        } catch {
          return false;
        }
      });
      return tests.every((test, index) => test(args[index]));
    },
  };
};

/** Whether a definition is a name that several functions share. */
export const isOverloaded = (definition: unknown): definition is Overloaded<string, Fn.Any> =>
  Predicate.hasProperty(definition, TypeId);

/** The functions a name that several share stands for. */
export const variantsOf = (shared: Overloaded<string, Fn.Any>): ReadonlyArray<Fn.Any> => {
  const variants: Array<Fn.Any> = [];
  (shared[TypeId as never] as Again)((fn) => {
    variants.push(fn);
    return fn;
  });
  return variants;
};

/**
 * The function that stands for `variants` under their name. The one called is
 * chosen by the number of arguments, then by their types among those that
 * take as many: the first whose types they fit. Arguments that fit none still
 * give data, of the first function that takes as many: encoding it fails.
 *
 * What it returns is a `Contract.Overloaded`, as what `Abi.parse` gives: a
 * program names it through `@ethect/core/Contract` in its declarations.
 */
export const overload = <const Name extends string, const Variants extends ReadonlyArray<Fn.Any>>(
  name: Name,
  // a tuple: inferred as one type, a function would stand for those that take more arguments
  variants: Variants,
): Overloaded<Name, Variants[number]> => {
  const candidates = variants.map(candidate);
  const chosen = (args: ReadonlyArray<unknown>): Fn.Any => {
    const sized = candidates.filter(({ count }) => count(args));
    const fitting = sized.length > 1 ? sized.find(({ types }) => types(args)) : undefined;
    return (fitting ?? sized[0] ?? candidates[0]!).fn;
  };
  const shared = (...args: ReadonlyArray<unknown>) => chosen(args)(...args);
  const again: Again = (change) => overload(name, variants.map(change));
  // Read by `Contract.extend`. It is no part of what the name is: not enumerable.
  Object.defineProperties(shared, { name: { value: name }, [TypeId]: { value: again } });
  return shared as never;
};
