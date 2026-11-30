/**
 * What a contract is made of, as plain data: two contracts that declare the
 * same definitions are equal by it, whatever built them.
 */
import { layoutOf, type Type } from "../../../src/abi/Type.ts";
import { definitionOf as errorOf } from "../../../src/contract/internal/error.ts";
import { definitionOf as eventOf } from "../../../src/contract/internal/event.ts";
import { TypeId } from "../../../src/contract/internal/function.ts";
import type { Err, Ev, Fn } from "../../../src/index.ts";

const layouts = (types: ReadonlyArray<Type<any>>) => types.map(layoutOf);

/** A function: what it is called by, the layout of what it takes, and of what it returns. */
export const shapeOfFunction = (fn: Fn.Any) => {
  const { inputs, outputs, errors } = fn[TypeId];
  return {
    name: fn.name,
    signature: fn.signature,
    selector: fn.selector,
    mutability: fn.mutability,
    inputs: layouts(inputs),
    outputs: layouts(outputs.types),
    // nothing, the one value, several by name or several by position
    result: outputs.result(outputs.types.map((_, index) => `value ${index}`)),
    errors: errors.map((error) => errorOf(error)?.signature),
  };
};

/** An event: its topic, and its fields as they are stored. */
export const shapeOfEvent = (event: Ev.Any) => {
  const definition = eventOf(event)!;
  return {
    ...definition,
    indexed: { names: definition.indexed.names, layouts: layouts(definition.indexed.types) },
    data: { names: definition.data.names, layouts: layouts(definition.data.types) },
  };
};

/** An error: its selector, and its fields. */
export const shapeOfError = (error: Err.Any) => {
  const definition = errorOf(error)!;
  const { names, types, refused } = definition.fields;
  return { ...definition, fields: { names, layouts: layouts(types), refused } };
};

/** The functions of a contract that is only known when the program runs. */
type Functions = Readonly<Record<string, { readonly signature?: string | undefined }>>;

/** The function under `key`. A key that holds none, or a name that several functions share, fails the test. */
export const functionAt = (fn: Functions, key: string): Fn.Any => {
  const one = fn[key];
  if (one?.signature === undefined) throw new Error(`${key} is not one function`);
  return one as Fn.Any;
};

interface Contract {
  readonly fn: Functions;
  readonly ev: Readonly<Record<string, Ev.Any>>;
  readonly err: Readonly<Record<string, Err.Any>>;
}

const mapped = <A, B>(record: Readonly<Record<string, A>>, shape: (value: A) => B) =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, shape(value)]));

/** A contract: each definition under its key. A name several functions share is said to be one. */
export const shapeOf = ({ fn, ev, err }: Contract) => ({
  fn: mapped(fn, (one) =>
    one.signature === undefined ? "overloaded" : shapeOfFunction(one as Fn.Any),
  ),
  ev: mapped(ev, shapeOfEvent),
  err: mapped(err, shapeOfError),
});
