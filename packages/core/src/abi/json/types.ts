// For flat params of a few types, as the parser of signatures is.
import type * as Fn from "../../contract/Fn.ts";
import type { Sol } from "../parse/types.ts";

type JsonInputs<List> = List extends readonly [{ readonly type: infer T }, ...infer Tail]
  ? [Sol<T>, ...JsonInputs<Tail>]
  : [];

type JsonOutput<List> = List extends readonly [{ readonly type: infer T }] ? Sol<T> : void;

/** The functions a JSON ABI declares, by name. */
export type FromJson<Json extends ReadonlyArray<unknown>> = {
  readonly [
    Item in Json[number] as Item extends {
      readonly type: "function";
      readonly name: infer Name extends string;
    }
      ? Name
      : never
  ]: Item extends {
    readonly name: infer Name extends string;
    readonly inputs: infer Inputs;
    readonly outputs: infer Outputs;
    readonly stateMutability: infer M extends Fn.Mutability;
  }
    ? Fn.Fn<Name, JsonInputs<Inputs>, JsonOutput<Outputs>, never, M>
    : never;
};
