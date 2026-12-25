/**
 * What a JSON ABI declares, in the types: each item as the definition
 * `Abi.fromJson` builds from it when the program runs.
 *
 * An item is read as it is written, and nothing is checked here: an item that
 * is not one of an ABI is left out, and a type that is not one of Solidity is
 * `unknown`. The function refuses them when the program runs.
 *
 * Every type here that a program can come to hold ends with `& {}`. It is then
 * shown, and written in the declarations a program emits, as the object it
 * is: a contract reads as its definitions, and no name of this file, which
 * nothing outside the package can import, is left in what a program exports.
 */
import type { Overloaded } from "../../contract/Contract.ts";
import type * as Err from "../../contract/Err.ts";
import type * as Ev from "../../contract/Ev.ts";
import type * as Fn from "../../contract/Fn.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type { Indexed, Reference, Type } from "../Type.ts";
import type { Fields as Written } from "../types/struct.ts";
import type { Elementary } from "./elementary.ts";

// --- values -------------------------------------------------------------------

/** `Length` items, up to 32 of them: a longer array is a list of any length. */
type Repeated<
  Item,
  Length extends string,
  Items extends ReadonlyArray<Item> = readonly [],
> = `${Items["length"]}` extends Length
  ? Items
  : Items["length"] extends 32
    ? ReadonlyArray<Item>
    : Repeated<Item, Length, readonly [...Items, Item]>;

/** `Item[]` or `Item[3]`. */
type Sized<Item, Length extends string> = Length extends ""
  ? ReadonlyArray<Item>
  : Repeated<Item, Length>;

/** The arrays written after a type, the innermost first: `[3][]` is a list of arrays of three. */
type Listed<Item, Dimensions> = Dimensions extends `[${infer Length}]${infer Outer}`
  ? Listed<Sized<Item, Length>, Outer>
  : Item;

/** The value of a type as a JSON ABI writes it, `components` being those of a tuple. */
type Valued<T, Components> = T extends keyof Elementary
  ? Elementary[T]
  : T extends `${infer Item}[${infer Length}]${infer Outer}`
    ? Listed<Sized<Valued<Item, Components>, Length>, Outer>
    : T extends "tuple"
      ? Composite<Components>
      : unknown;

/** What a value of a parameter is in TypeScript. */
type ValueOf<Parameter> = Parameter extends { readonly type: infer T }
  ? Valued<T, Parameter extends { readonly components: infer Components } ? Components : undefined>
  : unknown;

/** Values by position. */
type Positional<Parameters> = {
  readonly [Index in keyof Parameters]: ValueOf<Parameters[Index]>;
} & {};

/** Values under the names of their parameters. */
type ByName<Parameters extends { readonly name: string }> = {
  readonly [Parameter in Parameters as Parameter["name"]]: ValueOf<Parameter>;
} & {};

/**
 * The components of a tuple, or the several values a function returns: an
 * object when each has a name, a tuple when one has none.
 */
type Composite<Parameters> =
  Parameters extends ReadonlyArray<{ readonly name: string }>
    ? "" extends Parameters[number]["name"]
      ? Positional<Parameters>
      : ByName<Parameters[number]>
    : Parameters extends ReadonlyArray<unknown>
      ? Positional<Parameters>
      : unknown;

// --- definitions --------------------------------------------------------------

/** The arguments of a function: positional, and without names. */
type Arguments<Inputs extends ReadonlyArray<unknown>> = {
  -readonly [Index in keyof Inputs]: ValueOf<Inputs[Index]>;
} & {};

/** What a function returns: nothing, the one value there is, or several. */
type Returned<Outputs> = Outputs extends readonly []
  ? void
  : Outputs extends readonly [infer One]
    ? ValueOf<One>
    : Composite<Outputs>;

/**
 * What a function does to the chain: its `stateMutability`. An ABI from before
 * Solidity 0.4.16 has none, and says it with `constant` and `payable`.
 */
type MutabilityOf<Item> = Item extends { readonly stateMutability: infer M extends Fn.Mutability }
  ? M
  : Item extends { readonly constant: true }
    ? "view"
    : Item extends { readonly payable: true }
      ? "payable"
      : "nonpayable";

/** The function an item declares. `E` is the errors of its ABI. */
export type FunctionOf<Item, E> = Item extends {
  readonly name: infer Name extends string;
  readonly inputs: infer Inputs extends ReadonlyArray<unknown>;
}
  ? Fn.Fn<
      Name,
      Arguments<Inputs>,
      Item extends { readonly outputs: infer Outputs } ? Returned<Outputs> : void,
      E,
      MutabilityOf<Item>
    >
  : never;

/** The name of a field: its own, or `arg` and its place when it has none. */
type FieldName<Parameter, Index extends string> = Parameter extends {
  readonly name: infer Name extends string;
}
  ? Name extends ""
    ? `arg${Index}`
    : Name
  : `arg${Index}`;

/** The types Solidity stores in a topic as their hash: the field is then that hash. */
type Hashed = "string" | "bytes" | `tuple${string}` | `${string}]`;

/** The fields of an error, as `Err.make` takes them: a text is `Abi.string` itself. */
type Fields<Inputs> = {
  readonly [
    Index in keyof Inputs & `${number}` as FieldName<Inputs[Index], Index>
  ]: Inputs[Index] extends { readonly type: "string" }
    ? Reference<string>
    : Type<ValueOf<Inputs[Index]>>;
} & {};

/** The fields of an event, as `Ev.make` takes them: an indexed one is stored in a topic. */
type Topics<Inputs> = {
  readonly [
    Index in keyof Inputs & `${number}` as FieldName<Inputs[Index], Index>
  ]: Inputs[Index] extends { readonly indexed: true }
    ? Indexed<Inputs[Index] extends { readonly type: Hashed } ? Hex.Hex : ValueOf<Inputs[Index]>>
    : Type<ValueOf<Inputs[Index]>>;
} & {};

/** The error class an item declares: the one `Err.make` gives for its fields. */
type ErrorOf<Item> = Item extends {
  readonly name: infer Name extends string;
  readonly inputs: infer Inputs;
}
  ? Fields<Inputs> extends infer F extends Written
    ? ReturnType<typeof Err.make<Name, F>>
    : never
  : never;

/** The event class an item declares: the one `Ev.make` gives for its fields. */
type EventOf<Item> = Item extends {
  readonly name: infer Name extends string;
  readonly inputs: infer Inputs;
}
  ? Topics<Inputs> extends infer F extends Written
    ? ReturnType<typeof Ev.make<Name, F>>
    : never
  : never;

/** What an item declares, whatever its kind. */
type DefinitionOf<Item, E> = Item extends { readonly type: "function" }
  ? FunctionOf<Item, E>
  : Item extends { readonly type: "event" }
    ? EventOf<Item>
    : ErrorOf<Item>;

// --- names --------------------------------------------------------------------

/** An elementary type as a signature writes it: `uint` and `int` are 256 bits. */
type Canonical<T extends string> = T extends "uint" | "int"
  ? `${T}256`
  : T extends `${infer Integer extends "uint" | "int"}[${infer Arrays}`
    ? `${Integer}256[${Arrays}`
    : T;

/** The type of a parameter as a signature writes it: a tuple is its components. */
type Signed<Parameter> = Parameter extends {
  readonly type: `tuple${infer Arrays}`;
  readonly components: infer Components;
}
  ? `(${Joined<Components>})${Arrays}`
  : Parameter extends { readonly type: infer T extends string }
    ? Canonical<T>
    : never;

type Joined<Parameters, Read extends string = ""> = Parameters extends readonly [
  infer First,
  ...infer Rest,
]
  ? Joined<Rest, `${Read}${Read extends "" ? "" : ","}${Signed<First>}`>
  : Read;

/** `transfer(address,uint256)`: the name of an item, and the types it takes. */
type SignatureOf<Item> = Item extends {
  readonly name: infer Name extends string;
  readonly inputs: infer Inputs;
}
  ? `${Name}(${Joined<Inputs>})`
  : never;

/** Whether `T` is one type, and not several of them. */
type One<T, All = T> = T extends unknown ? ([All] extends [T] ? true : false) : never;

/** Whether the items of one name have signatures that differ: the name is then shared. */
type Shared<Items> = [One<Items>] extends [true]
  ? false
  : [One<SignatureOf<Items>>] extends [true]
    ? false
    : true;

/** The items of one kind that declare something, under their names. */
type Named<Items, Kind extends string> = {
  readonly [
    Item in Items as Item extends {
      readonly type: Kind;
      readonly name: infer Name extends string;
    }
      ? Item extends { readonly type: "event"; readonly anonymous: true }
        ? never
        : Name
      : never
  ]: Item;
};

/** Two records as the one object they make. */
type Merged<Records> = { readonly [Key in keyof Records]: Records[Key] } & {};

/**
 * The names that are none of their items': those that items of two kinds or more share, a
 * function, an event and an error of one name, and `then`, under which a definition would make
 * the contract thenable.
 */
type Clashing<Items> =
  | (keyof Named<Items, "function"> & keyof Named<Items, "event">)
  | (keyof Named<Items, "function"> & keyof Named<Items, "error">)
  | (keyof Named<Items, "event"> & keyof Named<Items, "error">)
  | "then";

/**
 * The functions of an ABI. A name that several functions share is one
 * function taking each of their argument lists, and each of them is under its
 * signature too: `Token["safeTransferFrom(address,address,uint256)"]`. A name
 * that clashes is none of theirs: each function of it is under `function` and
 * its signature.
 */
type Functions<Items, E, Clash, Groups = Named<Items, "function">> = {
  readonly [Name in keyof Groups as Name extends Clash ? never : Name]: Shared<
    Groups[Name]
  > extends true
    ? Overloaded<Name & string, FunctionOf<Groups[Name], E>>
    : FunctionOf<Groups[Name], E>;
} & BySignature<Overloads<Groups, Clash>, E, ""> &
  BySignature<Clashed<Groups, Clash>, E, "function ">;

/**
 * The events or the errors of an ABI. Those that share a name are each under
 * their signature, and nothing is under the name. A name that clashes is none
 * of theirs: each is under its kind and its signature, `event Paused(address)`.
 */
type Classes<Items, Kind extends string, Clash, Groups = Named<Items, Kind>> = {
  readonly [
    Name in keyof Groups as Name extends Clash
      ? never
      : Shared<Groups[Name]> extends true
        ? never
        : Name
  ]: DefinitionOf<Groups[Name], never>;
} & BySignature<Overloads<Groups, Clash>, never, ""> &
  BySignature<Clashed<Groups, Clash>, never, `${Kind} `>;

/** The items whose name several of them share, among names that do not clash. */
type Overloads<Groups, Clash> = {
  [Name in keyof Groups]: Name extends Clash
    ? never
    : Shared<Groups[Name]> extends true
      ? Groups[Name]
      : never;
}[keyof Groups];

/** The items whose name clashes. */
type Clashed<Groups, Clash> = {
  [Name in keyof Groups]: Name extends Clash ? Groups[Name] : never;
}[keyof Groups];

/** Definitions under their signatures, after a prefix. */
type BySignature<Items, E, Prefix extends string> = {
  readonly [Item in Items as `${Prefix}${SignatureOf<Item>}`]: DefinitionOf<Item, E>;
};

// --- a contract ---------------------------------------------------------------

/** The failures every function of an ABI can revert with: an instance of one of its errors. */
type Failures<Errs> = InstanceType<Extract<Errs[keyof Errs], Err.Any>>;

/**
 * The contract a JSON ABI declares, one record as `Contract.make` gives one: its functions,
 * events and errors side by side, typed when the ABI is `as const`, loose otherwise. A list of
 * signatures declares the contract of the items it is read into.
 *
 * A loose contract is the one of an ABI that is only known when the program runs: under any
 * name, a definition of any kind, whose function takes any arguments and returns `unknown`.
 * `Fn.isFn`, `Ev.isEv` and `Err.isErr` tell them apart.
 */
export type FromJson<Json extends ReadonlyArray<unknown>> = number extends Json["length"]
  ? Readonly<
      Record<
        string,
        | Fn.Fn<string, ReadonlyArray<unknown>, unknown, InstanceType<Err.Any>, Fn.Mutability>
        | Overloaded<
            string,
            Fn.Fn<string, ReadonlyArray<unknown>, unknown, InstanceType<Err.Any>, Fn.Mutability>
          >
        | Ev.Any
        | Err.Any
      >
    >
  : Merged<
      Functions<
        Json[number],
        Failures<Classes<Json[number], "error", Clashing<Json[number]>>>,
        Clashing<Json[number]>
      > &
        Classes<Json[number], "event", Clashing<Json[number]>> &
        Classes<Json[number], "error", Clashing<Json[number]>>
    >;
