import { Schema } from "effect";
import type { Solidity, TypeOf, Unconstructed } from "../../internal/abi.ts";
import { type Reference, reference } from "../Type.ts";
import { type Fields, fieldsOf } from "./struct.ts";

/** A struct as a class, to add methods to. */
export const Class =
  <Self>(name: string) =>
  <const F extends Fields>(
    fields: F & Solidity<F>,
  ): (new (value: TypeOf<F>) => TypeOf<F>) & Unconstructed<Reference<Self>> => {
    const Struct = Schema.Class<any>(name)(fieldsOf(fields)) as unknown as new (
      value: unknown,
      options?: Schema.MakeOptions,
    ) => object;
    // An instance is checked when it is encoded, as a plain struct is: `new` refuses no value.
    return reference(
      class extends Struct {
        constructor(value: unknown, options?: Schema.MakeOptions) {
          super(value, { ...options, disableChecks: true });
        }
      } as never,
    ) as never;
  };
