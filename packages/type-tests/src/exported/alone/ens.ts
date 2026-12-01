/** A program of names alone: it imports `@ethect/core/ens`, and never `@ethect/core`. */
import { Ens } from "@ethect/core/ens";
import { Effect } from "effect";

export const layer = Ens.layer();
export const address = Ens.address("vitalik.eth");
export const nameOf = (user: Parameters<typeof Ens.name>[0]) => Ens.name(user);
export const addressesOf = <const Names extends ReadonlyArray<string>>(names: Names) =>
  Effect.all(names.map((name) => Ens.address(name)));
