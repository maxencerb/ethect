/**
 * An item of a JSON ABI as what it declares: a function, an event or an error,
 * built as a definer builds it by hand. Nothing here fails: an item that is
 * not what an ABI holds declares a definition whose every use fails.
 */
import { Predicate } from "effect";
import * as Err from "../../contract/Err.ts";
import * as Ev from "../../contract/Ev.ts";
import type * as Fn from "../../contract/Fn.ts";
import { define } from "../../contract/internal/define.ts";
import { nothing, one, type Outputs, several } from "../../contract/internal/function.ts";
import { written } from "../../contract/internal/text.ts";
import { abiError } from "../../internal/abiError.ts";
import { refused } from "../types/make.ts";
import type { Type } from "../Type.ts";
import type { Fields } from "../types/struct.ts";
import { byName, nameOf, topicOf, typeOf } from "./type.ts";

/** A function, once the errors of its ABI are known: they are failures of its calls. */
type Define = (errors: ReadonlyArray<Err.Any>) => Fn.Any;

/** What an item declares. */
export type Declared =
  | { readonly kind: "function"; readonly define: Define }
  | { readonly kind: "event"; readonly event: Ev.Any }
  | { readonly kind: "error"; readonly error: Err.Any };

/** The kinds of item that declare something. */
export type Kind = Declared["kind"];

const MUTABILITIES: ReadonlyArray<unknown> = ["pure", "view", "nonpayable", "payable"];

/** Whether an item holds `true` under `key`. */
const flagged = (item: object, key: string): boolean =>
  Predicate.hasProperty(item, key) && item[key] === true;

/**
 * What a function does to the chain: its `stateMutability`. An ABI from before
 * Solidity 0.4.16 has none, and says it with `constant` and `payable`. None
 * for a `stateMutability` that is not one.
 */
const mutabilityOf = (item: object): Fn.Mutability | undefined => {
  const stated: unknown = Predicate.hasProperty(item, "stateMutability")
    ? item.stateMutability
    : undefined;
  if (stated !== undefined) {
    return MUTABILITIES.includes(stated) ? (stated as Fn.Mutability) : undefined;
  }
  return flagged(item, "constant") ? "view" : flagged(item, "payable") ? "payable" : "nonpayable";
};

/**
 * What a function returns: nothing, the one value there is, several by name
 * when each has a name, and by position when one has none.
 */
const outputsOf = (outputs: ReadonlyArray<unknown>): Outputs => {
  const types = outputs.map(typeOf);
  if (types.length === 0) return nothing;
  if (types.length === 1) return one(types[0]!);
  const fields = byName(outputs, types);
  return fields === undefined
    ? {
        types,
        result: (values) => values,
        values: (result) => (Array.isArray(result) ? result : []),
        refused: undefined,
      }
    : several(fields);
};

/**
 * The fields of an event or of an error, by name. A parameter without a name
 * is named by its place: `arg0`. Two fields of one name are no fields.
 */
const fieldsOf = (
  inputs: ReadonlyArray<unknown>,
  typeOf: (input: unknown) => Type<any, any>,
): Fields => {
  const names = inputs.map((input, index) => nameOf(input) ?? `arg${index}`);
  const before = new Set<string>();
  const twice = names.find((name) => before.size === before.add(name).size);
  return twice === undefined
    ? Object.fromEntries(names.map((name, index) => [name, typeOf(inputs[index])]))
    : { [twice]: refused(`Two fields are named ${twice}`) };
};

/** The declaration of a kind, from its name and its fields. */
const declare = {
  event: (name: string, fields: Fields): Declared => ({
    kind: "event",
    event: Ev.make(name, fields),
  }),
  error: (name: string, fields: Fields): Declared => ({
    kind: "error",
    error: Err.make(name, fields),
  }),
};

/**
 * A function of that name whose every use fails with `reason`. It is a view,
 * so that its data can be read as well as sent, and it does not encode:
 * whatever is done with it fails, and nothing throws.
 */
export const failingFunction = (name: string, reason: string): Define => {
  const outputs: Outputs = {
    types: [],
    result: () => undefined,
    values: () => [],
    refused: abiError("InvalidDefinition", reason),
  };
  return (errors) => define("view", name, { inputs: [refused(reason)], outputs, errors });
};

/**
 * What stands for an item that cannot be read: a definition under its name,
 * whose every use fails with `reason`.
 */
export const failing = (kind: Kind, name: string, reason: string): Declared =>
  kind === "function"
    ? { kind, define: failingFunction(name, reason) }
    : declare[kind](name, { [kind]: refused(reason) });

/**
 * The list an item holds under `key`. None for what is no list: an absent one is empty when
 * `optional`.
 */
const listAt = (
  item: object,
  key: string,
  optional = false,
): ReadonlyArray<unknown> | undefined => {
  const list: unknown = Predicate.hasProperty(item, key) ? item[key] : undefined;
  return Array.isArray(list) ? list : optional && list === undefined ? [] : undefined;
};

/** Why an item is refused for what it holds under `key`. */
const notAList = (name: string, key: string, item: object): string =>
  `The ${key} of ${name} are a list: ${written((item as Record<string, unknown>)[key])} is not one`;

/**
 * What an item of a JSON ABI declares. Nothing for what declares no function,
 * event or error: a constructor, `fallback`, `receive`, an anonymous event,
 * and what has no name to be reached by.
 */
export const declared = (item: unknown): Declared | undefined => {
  if (!Predicate.hasProperty(item, "type") || !Predicate.hasProperty(item, "name")) return;
  const { type: kind, name } = item;
  if (typeof name !== "string") return;
  if (kind !== "function" && kind !== "event" && kind !== "error") return;
  if (kind === "event" && flagged(item, "anonymous")) return;
  const inputs = listAt(item, "inputs");
  if (inputs === undefined) return failing(kind, name, notAList(name, "inputs", item));
  if (kind === "event") return declare.event(name, fieldsOf(inputs, topicOf));
  if (kind === "error") return declare.error(name, fieldsOf(inputs, typeOf));
  const mutability = mutabilityOf(item);
  if (mutability === undefined) {
    const reason = `The stateMutability of ${name} is pure, view, nonpayable or payable`;
    return failing(kind, name, reason);
  }
  const outputs = listAt(item, "outputs", true);
  if (outputs === undefined) return failing(kind, name, notAList(name, "outputs", item));
  const definition = { inputs: inputs.map(typeOf), outputs: outputsOf(outputs) };
  return { kind, define: (errors) => define(mutability, name, { ...definition, errors }) };
};
