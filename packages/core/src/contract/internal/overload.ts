/** Several functions under the name they share: one function that takes each of their argument lists. */
import { Predicate } from "effect";
import { layoutOf } from "../../abi/codec/layout.ts";
import { codecOf, isStop, type Layout, type Type } from "../../abi/Type.ts";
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

/** The types of what a function takes. */
const inputsOf = (fn: Fn.Any): ReadonlyArray<Type<any, any>> => fn[FnTypeId].inputs;

/** Whether a value is one of a type. */
const fits = (type: Type<any, any>, value: unknown): boolean => {
  try {
    return !isStop(codecOf(type).toPlain(value));
  } catch {
    return false;
  }
};

/**
 * Whether an object has a field, as the codec of a struct reads it: a member of every object, as
 * `toString`, is a field when it is the value's own.
 */
const has = (value: object, name: string): boolean =>
  Object.hasOwn(value, name) || (name in value && !(name in Object.prototype));

/**
 * How many fields of a value the structs of a layout have, at every depth. A struct takes an
 * object that has more fields than its own, and leaves the others out.
 */
const fieldsIn = (layout: Layout, value: unknown): number => {
  if (typeof value !== "object" || value === null) return 0;
  const list = Array.isArray(value);
  let count = 0;
  if (layout.kind === "array" && list)
    for (const item of value) count += fieldsIn(layout.item, item);
  for (const [index, { name, layout: part }] of (layout.components ?? []).entries()) {
    // a struct is given as an object, a tuple as a list
    if (list !== (name === undefined)) continue;
    if (name !== undefined && has(value, name)) count += 1;
    count += fieldsIn(part, value[(name ?? index) as never]);
  }
  return count;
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
 * chosen, in this order:
 *
 * 1. by the number of arguments;
 * 2. by the fields of the objects among them: the functions whose structs have
 *    the most of those fields. A struct leaves out a field it does not have, so
 *    a smaller one would take the object too, and drop the field;
 * 3. by the types: the first that the arguments fit.
 *
 * Arguments that fit none still give data, of the first that is left after the
 * fields: encoding it fails.
 *
 * What it returns is a `Contract.Overloaded`, as what `Abi.parse` gives: a
 * program names it through `@ethect/core/Contract` in its declarations.
 */
export const overload = <const Name extends string, const Variants extends ReadonlyArray<Fn.Any>>(
  name: Name,
  // a tuple: inferred as one type, a function would stand for those that take more arguments
  variants: Variants,
): Overloaded<Name, Variants[number]> => {
  const chosen = (args: ReadonlyArray<unknown>): Fn.Any => {
    const sized = variants.filter((fn) => inputsOf(fn).length === args.length);
    if (sized.length < 2) return sized[0] ?? variants[0]!;
    const fields = sized.map((fn) =>
      inputsOf(fn).reduce((sum, type, index) => sum + fieldsIn(layoutOf(type), args[index]), 0),
    );
    const most = Math.max(...fields);
    const meant = sized.filter((_, index) => fields[index] === most);
    const fitting = meant.find((fn) =>
      inputsOf(fn).every((type, index) => fits(type, args[index])),
    );
    return fitting ?? meant[0]!;
  };
  const shared = (...args: ReadonlyArray<unknown>) => chosen(args)(...args);
  const again: Again = (change) => overload(name, variants.map(change));
  // Read by `Contract.extend`. It is no part of what the name is: not enumerable.
  Object.defineProperties(shared, { name: { value: name }, [TypeId]: { value: again } });
  return shared as never;
};
