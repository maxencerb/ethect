/**
 * A contract as one record of its definitions: functions, events and errors
 * side by side, under their names. How the errors of a record become failures
 * of its functions, how two records make one, and how a record is put at an
 * address. `Contract.make`, `Contract.extend`, `Abi.parse` and `Abi.fromJson`
 * all end here.
 */
import type * as Err from "../Err.ts";
import type * as Ev from "../Ev.ts";
import type * as Fn from "../Fn.ts";
import type * as Address from "../../primitives/Address.ts";
import { at, Read, reads, Write } from "./bound.ts";
import { withErrors, withRules } from "./define.ts";
import { definitionOf as errorOf } from "./error.ts";
import { definitionOf as eventOf } from "./event.ts";
import { TypeId as FnTypeId, type Rules } from "./function.ts";
import { type Again, isOverloaded, TypeId as Shared, variantsOf } from "./overload.ts";

/**
 * What a record holds under a key: a function, a name several functions share, an event, an error.
 */
export type Definition = Fn.Any | ((...args: ReadonlyArray<any>) => unknown) | Ev.Any | Err.Any;

export type Definitions = Readonly<Record<string, Definition>>;

// Each kind is told by the key it holds its definition under: a function and a name that several
// share are JS functions, and an event and an error are classes, so `typeof` tells none apart.
const isFunction = (definition: unknown): definition is Fn.Any =>
  typeof definition === "function" && FnTypeId in definition;
const isEvent = (definition: unknown): definition is Ev.Any => eventOf(definition) !== undefined;
// an error is a class `Err.make` built, as `Err.isErr` says
const isError = (definition: unknown): definition is Err.Any => errorOf(definition) !== undefined;
const isDefinition = (value: unknown): value is Definition =>
  isFunction(value) || isOverloaded(value) || isEvent(value) || isError(value);

/** The prefix of a key that holds a definition under its kind: `event Paused(address)`. */
const KIND = /^(?:function|event|error) /;

/**
 * The name a key is of: `transfer` for `transfer`, `transfer(address,uint256)` and
 * `function transfer(…)`.
 */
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
  return [[`error ${errorOf(one)?.signature}`, one]];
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

/** Where a contract put at an address holds that address: no name of a function can be it. */
const At = Symbol.for("@ethect/core/Contract/at");

/** Where a contract put at an address holds the record it was made of: on its prototype. */
const Of = Symbol.for("@ethect/core/Contract/of");

/** A contract put at an address. */
interface Placed {
  readonly [At]: Address.Address;
}

/** The address of a contract put at one, and the functions it holds, under their names. */
export const placement = (
  bound: object,
): {
  readonly at: Address.Address;
  readonly functions: ReadonlyArray<readonly [string, Fn.Any]>;
} => {
  const { [At]: at, [Of]: record } = bound as Placed & { readonly [Of]: Definitions };
  // a name that several functions share is left out: each of them is under its signature too
  return {
    at,
    functions: Object.entries(record).flatMap(([key, one]) =>
      isFunction(one) ? [[key, one]] : [],
    ),
  };
};

/**
 * A function of a contract, as a member of the contract at an address: read, it gives the
 * function bound to that address, so that `usdc.balanceOf` is a function of its own, passed
 * to `Effect.forEach` or `map` as it is. It takes the arguments its definition declares and
 * drops the rest: the index and the list a `map` gives are not arguments of the function.
 * A name that several functions share takes all it is given and picks by it, so it is handed
 * over with an arrow, `(id) => c.get(id)`: given the index too, it picks the one of two.
 */
const member = (definition: Fn.Any | ((...args: ReadonlyArray<any>) => unknown)) => {
  // a name that several functions share picks by its arguments: the data says which
  if (!isFunction(definition)) {
    return function (this: Placed) {
      const to = this[At];
      return (...args: ReadonlyArray<unknown>) =>
        at(to, definition(...args) as Fn.Data<any, any, any, any>);
    };
  }
  const Bound = (reads(definition) ? Read : Write) as typeof Write;
  const count = definition[FnTypeId].inputs.length;
  return function (this: Placed) {
    const to = this[At];
    // sliced only when it has more: a copy of every list, or a cut in it, makes each call slower
    return (...args: ReadonlyArray<unknown>) =>
      new Bound(to, definition(...(args.length > count ? args.slice(0, count) : args)), undefined);
  };
};

/** What a contract at an address is as a string: `Contract(0x…)`, with the address it is at. */
const shown = function (this: Placed) {
  return `Contract(${this[At]})`;
};

/**
 * The record, as something to apply to an address: `Erc20(USDC)` holds each function of the
 * record, bound to that address. The definitions stay under their names on it, whatever the
 * name: a function called `name`, `length`, `call` or `toString` takes the place of the JS
 * function's own, and the contract at an address inherits nothing but its functions, and
 * under a symbol what it is as a string.
 */
export const callable = (record: Definitions): Definitions => {
  // No inherited member: a function called `constructor` or `toString` is the contract's. Its
  // only other members are under symbols, which no name of a function can be: as a string, it
  // is `Contract(0x…)`, and its record. Node's console shows the address under the symbol it is
  // kept at.
  const functions = Object.create(null) as Record<PropertyKey, unknown>;
  functions[Symbol.toPrimitive] = shown;
  functions[Of] = record;
  const Placed = function (this: { [At]: Address.Address }, to: Address.Address) {
    this[At] = to;
  } as unknown as new (to: Address.Address) => Placed;
  Placed.prototype = functions;
  const contract = (to: Address.Address): Placed => new Placed(to);
  // a function's own, which a definition of that name takes the place of, in the order given
  delete (contract as { name?: unknown }).name;
  delete (contract as { length?: unknown }).length;
  for (const [key, value] of Object.entries(record)) {
    Object.defineProperty(contract, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    if (isFunction(value) || isOverloaded(value)) {
      Object.defineProperty(functions, key, { get: member(value), enumerable: true });
    }
  }
  return contract as unknown as Definitions;
};

/** The errors among definitions. */
const errorsIn = (definitions: Definitions): ReadonlyArray<Err.Any> =>
  Object.values(definitions).filter(isError);

/**
 * The definitions a value holds: what is not a function, a name several share, an event or an
 * error is left out. What is no record and no contract holds none, and nothing throws: the
 * types refuse a value that is no object, a list, and a function that gives no object.
 */
const definitionsOf = (value: unknown): Definitions =>
  (typeof value === "object" || typeof value === "function") &&
  value !== null &&
  !Array.isArray(value) &&
  !isDefinition(value)
    ? Object.fromEntries(Object.entries(value).filter(([, one]) => isDefinition(one)))
    : {};

/** The record of these definitions, the errors among them failures of every function. */
export const make = (value: Definitions): Definitions => {
  const definitions = definitionsOf(value);
  return callable(failing(definitions, errorsIn(definitions), []));
};

/**
 * The definitions of a contract and of another, in one record. What the other declares under a
 * name takes the place of what the contract had under that name, under its signatures, and
 * under a kind and a signature: whatever its kind. The errors of the record are failures of
 * every function, and the errors replaced are no longer.
 */
export const extend = (contract: Definitions, extension: Definitions): Definitions => {
  const base = definitionsOf(contract);
  const more = definitionsOf(extension);
  const names = new Set(Object.keys(more).map(nameOf));
  const kept = Object.entries(base).filter(([key]) => !names.has(nameOf(key)));
  const merged = { ...Object.fromEntries(kept), ...more };
  const errors = errorsIn(merged);
  const gone = errorsIn(base).filter((error) => !errors.includes(error));
  return callable(failing(merged, errors, gone));
};

/**
 * The record of a contract, the functions named with rules of their own: each a new function,
 * with a memory of its own. A name that several functions share holds the new ones where it
 * held the old. The others are the same functions, with the same memory.
 */
export const rules = (
  contract: Definitions,
  byName: Readonly<Record<string, Rules>>,
): Definitions => {
  const definitions = definitionsOf(contract);
  const made = failing(definitions, errorsIn(definitions), []);
  const ruled = new Map<Fn.Any, Fn.Any>();
  for (const [key, said] of Object.entries(byName)) {
    const fn = made[key];
    if (isFunction(fn)) ruled.set(fn, withRules(fn, said));
  }
  const change = (fn: Fn.Any): Fn.Any => ruled.get(fn) ?? fn;
  // under a name several share, a function said to have no side effects is still sent, as the
  // name's type says: it reads under its signature
  const shared = (fn: Fn.Any): Fn.Any => {
    const one = change(fn);
    return one.mutability === fn.mutability ? one : fn;
  };
  const record: Record<string, Definition> = {};
  for (const [key, one] of Object.entries(made)) {
    const value = isOverloaded(one)
      ? variantsOf(one).some((fn) => ruled.has(fn))
        ? (one[Shared as never] as Again)(shared)
        : one
      : isFunction(one)
        ? change(one)
        : one;
    Object.defineProperty(record, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return callable(record);
};
