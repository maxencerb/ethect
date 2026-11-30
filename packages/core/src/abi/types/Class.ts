import { Schema } from "effect";
import type { Solidity, TypeOf } from "../../internal/abi.ts";
import { type Reference, reference } from "../Type.ts";
import { type Fields, fieldsOf } from "./struct.ts";

/**
 * A struct as a class, to add methods to.
 *
 * What it gives is the type without what constructs it: every schema declares
 * a constructor of nothing, `new (_: never): {}`, which a class has to replace
 * with its own to be extended. `Omit` of no member keeps every member and
 * drops that constructor. It is written with `Omit` and not with `keyof`,
 * which a program that emits its declarations would write with `Self` in it.
 */
export const Class =
  <Self>(name: string) =>
  <const F extends Fields>(
    fields: F & Solidity<F>,
  ): (new (value: TypeOf<F>) => TypeOf<F>) & Omit<Reference<Self>, never> => {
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
