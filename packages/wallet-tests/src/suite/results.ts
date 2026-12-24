/**
 * What the last runs found, kept in `results/`: the documentation is made from these files. They
 * are written by the tests alone (`-u`), and a run that finds something else fails.
 */
import { fileURLToPath } from "node:url";
import type { TestContext } from "@effect/vitest";
import { Effect } from "effect";
import type { Differences } from "./expected.ts";
import type { Facts } from "./Scenario.ts";
import { type Name, scenarios } from "./scenarios.ts";

export interface Results {
  readonly name: string;
  /** What was run: the release of an extension, the packages of a handler. */
  readonly version: string;
  readonly facts: { readonly [N in Name]?: Facts };
  /** Why some facts are not those of the standard, by scenario. */
  readonly because: { readonly [N in Name]?: string };
}

/** Compares the facts of a whole run with the file, or writes it when vitest updates snapshots. */
export const match = (
  { expect }: TestContext,
  file: string,
  tested: { readonly name: string; readonly version: string; readonly differs: Differences },
  found: ReadonlyMap<Name, Facts>,
) =>
  Effect.promise(async () => {
    const names = (Object.keys(scenarios) as Array<Name>).filter((name) => found.has(name));
    const results: Results = {
      name: tested.name,
      version: tested.version,
      facts: Object.fromEntries(names.map((name) => [name, found.get(name)])),
      because: Object.fromEntries(
        names.flatMap((name) => {
          const difference = tested.differs[name];
          return difference === undefined ? [] : [[name, difference.because]];
        }),
      ),
    };
    await expect(`${JSON.stringify(results, undefined, 2)}\n`).toMatchFileSnapshot(
      fileURLToPath(new URL(`../../results/${file}.json`, import.meta.url)),
    );
  });
