/**
 * A contract as one record of its definitions: functions, events and errors
 * side by side, under their names. How the errors of a record become failures
 * of its functions, and how two records make one. `Contract.make`,
 * `Contract.extend`, `Abi.parse` and `Abi.fromJson` all end here.
 */
import type * as Err from "../Err.ts";
import type * as Ev from "../Ev.ts";
import type * as Fn from "../Fn.ts";
import { withErrors } from "./define.ts";
import { definitionOf as errorOf } from "./error.ts";
import { definitionOf as eventOf } from "./event.ts";
import { TypeId as FnTypeId } from "./function.ts";
import { type Again, isOverloaded, TypeId as Shared, variantsOf } from "./overload.ts";

/** What a record holds under a key: a function, a name several functions share, an event, an error. */
export type Definition = Fn.Any | ((...args: ReadonlyArray<any>) => unknown) | Ev.Any | Err.Any;

export type Definitions = Readonly<Record<string, Definition>>;

// Each kind is told by the key it holds its definition under: a function and a name that several
// share are JS functions, and an event and an error are classes, so `typeof` tells none apart.
const isFunction = (definition: unknown): definition is Fn.Any =>
  typeof definition === "function" && FnTypeId in definition;
const isEvent = (definition: unknown): definition is Ev.Any => eventOf(definition) !== undefined;
// an error is what is none of the others, as `Contract.Errors` says
const isError = (definition: unknown): definition is Err.Any =>
  !isFunction(definition) && !isOverloaded(definition) && !isEvent(definition);

/** The prefix of a key that holds a definition under its kind: `event Paused(address)`. */
const KIND = /^(?:function|event|error) /;

/** The name a key is of: `transfer` for `transfer`, `transfer(address,uint256)` and `function transfer(…)`. */
const nameOf = (key: string): string => {
  const bare = key.replace(KIND, "");
  const parenthesis = bare.indexOf("(");
  return parenthesis === -1 ? bare : bare.slice(0, parenthesis);
};

/**
 * Where a definition goes in the record. Under `then`, it would make the record thenable, and
 * `await` would call it: it goes under its kind and its signature, as a name that two kinds
 * share does, `function then(uint256)`. A name that several functions share is each of them.
 */
const placed = (key: string, one: Definition): ReadonlyArray<readonly [string, Definition]> => {
  if (key !== "then") return [[key, one]];
  if (isOverloaded(one)) return variantsOf(one).map((fn) => [`function ${fn.signature}`, fn]);
  if (isFunction(one)) return [[`function ${one.signature}`, one]];
  const event = eventOf(one);
  if (event !== undefined) return [[`event ${event.signature}`, one]];
  return [[`error ${errorOf(one)?.signature ?? `${one.name}()`}`, one]];
};

/**
 * The record with each function failing with `errors`, and no longer with those of `gone`. A
 * function is made once: a name that several share holds the same functions as their
 * signatures do.
 */
const failing = (
  definitions: Definitions,
  errors: ReadonlyArray<Err.Any>,
  gone: ReadonlyArray<Err.Any>,
): Definitions => {
  const made = new Map<Fn.Any, Fn.Any>();
  const fail = (fn: Fn.Any): Fn.Any => {
    const next = made.get(fn) ?? withErrors(fn, errors, gone);
    made.set(fn, next);
    return next;
  };
  const record: Record<string, Definition> = {};
  for (const [key, one] of Object.entries(definitions)) {
    for (const [at, definition] of placed(key, one)) {
      const value = isOverloaded(definition)
        ? (definition[Shared as never] as Again)(fail)
        : isFunction(definition)
          ? fail(definition)
          : definition;
      // a definition named `__proto__` is a key of its own, and not the prototype
      Object.defineProperty(record, at, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return record;
};

/** The errors among definitions. */
const errorsIn = (definitions: Definitions): ReadonlyArray<Err.Any> =>
  Object.values(definitions).filter(isError);

/** The record of these definitions, the errors among them failures of every function. */
export const make = (definitions: Definitions): Definitions =>
  failing(definitions, errorsIn(definitions), []);

/**
 * The definitions of a contract and of another, in one record. What the other declares under a
 * name takes the place of what the contract had under that name, under its signatures, and
 * under a kind and a signature: whatever its kind. The errors of the record are failures of
 * every function, and the errors replaced are no longer.
 */
export const extend = (base: Definitions, more: Definitions): Definitions => {
  const names = new Set(Object.keys(more).map(nameOf));
  const kept = Object.entries(base).filter(([key]) => !names.has(nameOf(key)));
  const merged = { ...Object.fromEntries(kept), ...more };
  const errors = errorsIn(merged);
  const gone = errorsIn(base).filter((error) => !errors.includes(error));
  return failing(merged, errors, gone);
};
