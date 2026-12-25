/**
 * What a contract is made of, as plain data: two contracts that declare the
 * same definitions are equal by it, whatever built them.
 */
import { layoutOf, type Type } from "../../../src/abi/Type.ts";
import { definitionOf as errorOf } from "../../../src/contract/internal/error.ts";
import { definitionOf as eventOf } from "../../../src/contract/internal/event.ts";
import { TypeId } from "../../../src/contract/internal/function.ts";
import { Err, Ev, Fn } from "../../../src/index.ts";

const layouts = (types: ReadonlyArray<Type<any, any>>) => types.map(layoutOf);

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

/**
 * A contract that is only known when the program runs: definitions of any kind, under any key.
 * A contract is a function that holds them: what an address is given to.
 */
type Definitions = object;

/** The function under `key`. A key that holds none, or holds a name several functions share, fails the test. */
export const functionAt = (contract: Definitions, key: string): Fn.Any => {
  const one = (contract as Readonly<Record<string, unknown>>)[key];
  if (!Fn.isFn(one)) throw new Error(`${key} is not one function`);
  return one;
};

/** A definition, as what it is made of. A name several functions share is said to be one. */
const shapeOfDefinition = (one: unknown) =>
  Fn.isFn(one)
    ? shapeOfFunction(one)
    : Ev.isEv(one)
      ? shapeOfEvent(one)
      : Err.isErr(one)
        ? shapeOfError(one)
        : "overloaded";

/** A contract: each definition under its key. */
export const shapeOf = (contract: Definitions) =>
  Object.fromEntries(Object.entries(contract).map(([key, one]) => [key, shapeOfDefinition(one)]));
