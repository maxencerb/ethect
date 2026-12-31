/** A program of names alone: it imports `@ethect/core/ens`, and never `@ethect/core`. */
import { Ens } from "@ethect/core/ens";
import { Effect, Option } from "effect";

export const layer = Ens.layer();
export const account = Ens.lookup("vitalik.eth");
export const address = Ens.address("vitalik.eth");
export const node = Ens.namehash("vitalik.eth");
export const resolver = Ens.resolver("vitalik.eth");
export const written = Effect.map(Ens.records("vitalik.eth"), (records) =>
  records.setText("url", "x"),
);
export const mine = (user: Parameters<typeof Ens.canWrite>[1]) => Ens.canWrite("vitalik.eth", user);
export const several = Effect.map(Ens.records("vitalik.eth"), (records) => records.set({}));
export const nameOf = (user: Parameters<typeof Ens.name>[0]) => Ens.name(user);
export const addressesOf = <const Names extends ReadonlyArray<string>>(names: Names) =>
  Effect.all(names.map((name) => Ens.address(name)));
export const primary = Ens.name;
export const shown = <A>(name: string, of: (avatar: string) => A) =>
  Effect.map(Ens.avatar(name), Option.map(of));
export const text = Ens.text("vitalik.eth", "url");
export class Names extends Ens.Ens {}
export const service = Ens.Ens;
