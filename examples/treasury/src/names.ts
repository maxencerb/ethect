import { Effect, Option } from "effect";
import { useEffect, useMemo, useState } from "react";
import { Address } from "@ethect/core";
import { Ens } from "@ethect/core/ens";
import { run } from "./ethect.ts";
import { useRun } from "./hooks.ts";
import type { Found } from "./list.ts";

const lookUp = (name: string) =>
  Ens.address(name).pipe(
    Effect.map(
      Option.match({
        onSome: (address): Found => ({ status: "found", address }),
        onNone: (): Found => ({ status: "problem", problem: `${name} has no address` }),
      }),
    ),
    // A name that cannot be right is wrong for good. What does not answer is asked again.
    Effect.catchIf(
      (error) => error._tag === "EnsError" && error.reason === "InvalidName",
      () => Effect.succeed<Found>({ status: "problem", problem: `${name} is no valid name` }),
    ),
  );

/** The addresses of names, looked up once the typing stops. A name keeps its answer for the visit. */
export function useNames(names: ReadonlyArray<string>): ReadonlyMap<string, Found> {
  const [found, setFound] = useState<ReadonlyMap<string, Found>>(new Map());
  const missing = names.filter((name) => (found.get(name)?.status ?? "looking") === "looking");
  const wanted = [...new Set(missing)].join("\n");
  useRun(
    useMemo(() => {
      if (wanted === "") return Effect.void;
      const settle = (name: string) => (answer: Found) =>
        Effect.sync(() => setFound((last) => new Map(last).set(name, answer)));
      const look = (name: string): Effect.Effect<void, never, Ens.Ens> =>
        lookUp(name).pipe(
          Effect.flatMap(settle(name)),
          Effect.catch(() => Effect.andThen(Effect.sleep("3 seconds"), look(name))),
        );
      return Effect.sleep("300 millis").pipe(
        Effect.andThen(
          Effect.forEach(wanted.split("\n"), look, { concurrency: "unbounded", discard: true }),
        ),
      );
    }, [wanted]),
  );
  return found;
}

export const short = (address: Address.Address) => {
  const text = Address.checksum(address);
  return `${text.slice(0, 6)}…${text.slice(-4)}`;
};

/** What each account calls itself, or its address cut short. */
export function useOwners(owners: ReadonlyArray<Address.Address>) {
  const [names, setNames] = useState<ReadonlyMap<Address.Address, string>>(new Map());
  const key = owners.join();
  useEffect(() => {
    for (const owner of key === "" ? [] : (key.split(",") as Array<Address.Address>)) {
      run(
        Ens.name(owner).pipe(
          Effect.map(Option.map((name) => setNames((last) => new Map(last).set(owner, name)))),
          Effect.ignore, // the address says enough
        ),
      );
    }
  }, [key]);
  return (owner: Address.Address) => names.get(owner) ?? short(owner);
}
