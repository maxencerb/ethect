/** The contract a list of declarations makes: what `Abi.fromJson` and `Abi.parse` give. */
import type * as Contract from "../../contract/Contract.ts";
import type * as Err from "../../contract/Err.ts";
import type * as Ev from "../../contract/Ev.ts";
import type * as Fn from "../../contract/Fn.ts";
import { definitionOf as errorOf } from "../../contract/internal/error.ts";
import { definitionOf as eventOf } from "../../contract/internal/event.ts";
import type * as Address from "../../primitives/Address.ts";
import type { Declared } from "./item.ts";
import { overload } from "./overload.ts";
import type { Overloaded } from "./types.ts";

/** What a definition is known by. */
interface Named {
  readonly name: string;
  readonly signature: string;
}

/**
 * Definitions under their names. One that is declared twice is there once.
 * Those that share a name are each under their signature, and the name itself
 * holds what `shared` makes of them, or nothing.
 */
const sorted = <D, S = never>(
  definitions: ReadonlyArray<D>,
  known: (definition: D) => Named | undefined,
  shared?: (name: string, variants: ReadonlyArray<D>) => S,
): Readonly<Record<string, D | S>> => {
  const groups = new Map<string, Map<string, D>>();
  for (const definition of definitions) {
    const { name, signature } = known(definition) ?? { name: "", signature: "" };
    const group = groups.get(name) ?? new Map<string, D>();
    if (!group.has(signature)) group.set(signature, definition);
    groups.set(name, group);
  }
  const entries = [...groups].flatMap(([name, group]): Array<[string, D | S]> => {
    if (group.size === 1) return [[name, [...group.values()][0]!]];
    return shared === undefined
      ? [...group]
      : [[name, shared(name, [...group.values()])], ...group];
  });
  return Object.fromEntries(entries);
};

type Functions = Readonly<Record<string, Fn.Any | Overloaded<string, Fn.Any>>>;

/**
 * The contract of what an ABI declares. Every error is a failure of every
 * function, as in `Contract.make`. A name that several functions share is one
 * function that takes each of their argument lists.
 */
export const contractOf = (
  declarations: ReadonlyArray<Declared>,
): Contract.Contract<
  Functions,
  Readonly<Record<string, Ev.Any>>,
  Readonly<Record<string, Err.Any>>
> => {
  const only = <Kind extends Declared["kind"]>(kind: Kind) =>
    declarations.filter(
      (declaration): declaration is Extract<Declared, { kind: Kind }> => declaration.kind === kind,
    );
  const errors = only("error").map(({ error }) => error);
  const events = only("event").map(({ event }) => event);
  const functions = only("function").map(({ define }) => define(errors));
  const fn = sorted(functions, (one) => one, overload);
  return {
    fn,
    ev: sorted(events, eventOf),
    err: sorted(errors, errorOf),
    at: (to: Address.Address) =>
      Object.fromEntries(Object.entries(fn).map(([name, one]) => [name, one.at(to)])),
  };
};
