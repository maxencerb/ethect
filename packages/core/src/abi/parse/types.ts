// A parser for flat params of a few types. The real one is the port of abitype's.
import type * as Fn from "../../contract/Fn.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";

/** What a Solidity type written in a signature is in TypeScript. */
export type Sol<T> = T extends "address"
  ? Address.Address
  : T extends "bool"
    ? boolean
    : T extends "string"
      ? string
      : T extends `bytes${string}`
        ? Hex.Hex
        : T extends `uint${infer Bits}` | `int${infer Bits}`
          ? Bits extends "8" | "16" | "24" | "32" | "40" | "48"
            ? number
            : bigint
          : unknown;

type Trim<S> = S extends ` ${infer R}` ? Trim<R> : S extends `${infer R} ` ? Trim<R> : S;

type Split<S> = S extends ""
  ? []
  : S extends `${infer Head},${infer Tail}`
    ? [Trim<Head>, ...Split<Tail>]
    : [Trim<S>];

type Param<S> = S extends `${infer T} ${string}` ? [Sol<T>] : [Sol<S>];

type Params<List> = List extends [infer Head, ...infer Tail]
  ? [...Param<Head>, ...Params<Tail>]
  : [];

type Mutability<Rest> = Rest extends `${string} view${string}`
  ? "view"
  : Rest extends `${string} pure${string}`
    ? "pure"
    : Rest extends `${string} payable${string}`
      ? "payable"
      : "nonpayable";

type Output<Rest> = Rest extends `${string}returns (${infer T})`
  ? Trim<T> extends `${infer Named} ${string}`
    ? Sol<Named>
    : Sol<Trim<T>>
  : void;

/** The function a signature declares. */
export type ParseFn<S> = S extends `function ${infer Name}(${infer Inputs})${infer Rest}`
  ? Fn.Fn<Name, Params<Split<Inputs>>, Output<Rest>, never, Mutability<Rest>>
  : never;

/** The functions a list of signatures declares, by name. */
export type ParseAll<Signatures extends ReadonlyArray<string>> = {
  readonly [
    S in Signatures[number] as S extends `function ${infer Name}(${string}` ? Name : never
  ]: ParseFn<S>;
};
