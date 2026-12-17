/** The contract a list of declarations makes: what `Abi.fromJson` and `Abi.parse` give. */
import type * as Err from "../../contract/Err.ts";
import type * as Ev from "../../contract/Ev.ts";
import type * as Fn from "../../contract/Fn.ts";
import { callable, type Definitions } from "../../contract/internal/contract.ts";
import { definitionOf as errorOf } from "../../contract/internal/error.ts";
import { definitionOf as eventOf } from "../../contract/internal/event.ts";
import { overload } from "../../contract/internal/overload.ts";
import type { Declared } from "./item.ts";

/** What a definition is known by. */
interface Named {
  readonly name: string;
  readonly signature: string;
}

/** Definitions of one kind, grouped by name, each signature once. */
const grouped = <D>(
  definitions: ReadonlyArray<D>,
  known: (definition: D) => Named | undefined,
): Map<string, Map<string, D>> => {
  const groups = new Map<string, Map<string, D>>();
  for (const definition of definitions) {
    const { name, signature } = known(definition) ?? { name: "", signature: "" };
    const group = groups.get(name) ?? new Map<string, D>();
    if (!group.has(signature)) group.set(signature, definition);
    groups.set(name, group);
  }
  return groups;
};

/**
 * Definitions of one kind under their keys. One that is alone under its name is under the
 * name. Those that share a name are each under their signature, and the name holds what
 * `shared` makes of them, or nothing. A name in `clashing` is none of theirs: each is under
 * its kind and its signature.
 */
const sorted = <D, S = never>(
  kind: "function" | "event" | "error",
  groups: Map<string, Map<string, D>>,
  clashing: ReadonlySet<string>,
  shared?: (name: string, variants: ReadonlyArray<D>) => S,
): ReadonlyArray<readonly [string, D | S]> =>
  [...groups].flatMap(([name, group]): Array<readonly [string, D | S]> => {
    if (clashing.has(name)) {
      return [...group].map(([signature, one]) => [`${kind} ${signature}`, one]);
    }
    if (group.size === 1) return [[name, [...group.values()][0]!]];
    return shared === undefined
      ? [...group]
      : [[name, shared(name, [...group.values()])], ...group];
  });

/**
 * The names that are none of their definitions': those that definitions of two kinds or more
 * have, and `then`, under which a definition would make the record thenable.
 */
const clashingOf = (...kinds: ReadonlyArray<ReadonlyMap<string, unknown>>): ReadonlySet<string> => {
  const seen = new Map<string, number>();
  for (const kind of kinds) {
    for (const name of kind.keys()) seen.set(name, (seen.get(name) ?? 0) + 1);
  }
  return new Set(["then", ...[...seen].filter(([, count]) => count > 1).map(([name]) => name)]);
};

/**
 * The contract of what an ABI declares: one record of its functions, events
 * and errors. Every error is a failure of every function, as in
 * `Contract.make`. A name that several functions share is one function that
 * takes each of their argument lists.
 *
 * A name that a function, an event or an error share, which Solidity refuses
 * in one contract but an ABI can hold (an event a library emits, an error it
 * reverts with, ABIs merged), is none of theirs: each is under its kind and its
 * signature, `event Paused(address)`. So is `then`, which would make the record
 * thenable. Nothing is thrown, and the types say so.
 */
export const contractOf = (declarations: ReadonlyArray<Declared>): Definitions => {
  const only = <Kind extends Declared["kind"]>(kind: Kind) =>
    declarations.filter(
      (declaration): declaration is Extract<Declared, { kind: Kind }> => declaration.kind === kind,
    );
  const errors: ReadonlyArray<Err.Any> = only("error").map(({ error }) => error);
  const events: ReadonlyArray<Ev.Any> = only("event").map(({ event }) => event);
  const functions: ReadonlyArray<Fn.Any> = only("function").map(({ define }) => define(errors));
  const fns = grouped(functions, (one) => one);
  const evs = grouped(events, eventOf);
  const errs = grouped(errors, errorOf);
  const clashing = clashingOf(fns, evs, errs);
  return callable(
    Object.fromEntries([
      ...sorted("function", fns, clashing, overload),
      ...sorted("event", evs, clashing),
      ...sorted("error", errs, clashing),
    ]) as Definitions,
  );
};
