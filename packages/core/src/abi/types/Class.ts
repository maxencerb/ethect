import { Data, Pipeable } from "effect";
import type { ErrorOf, Solidity, TypeOf } from "../../internal/abi.ts";
import type { Fields } from "../Abi.ts";
import { type Codec, codecOf, isStop, type Reference, Refusal, TypeId } from "../Type.ts";
import { fieldsOf } from "./struct.ts";

/** The codec of each class built on a struct, made on first use: a subclass decodes to itself. */
const codecs = new WeakMap<Function, Codec<any, unknown>>();

/**
 * A struct as a class, to add methods to. Its instances compare by their
 * fields, as `Data` classes do. A value is encoded only when it is an instance:
 * `new` refuses no value, and a value is checked when it is encoded.
 */
export const Class =
  <Self>(name: string) =>
  <const F extends Fields>(
    fields: F & Solidity<F>,
  ): (new (value: TypeOf<F>) => TypeOf<F>) & Reference<Self, ErrorOf<F>> => {
    const struct = codecOf(fieldsOf(fields));
    const expected = `Expected ${name}`;
    class Struct extends Data.Class<any> {
      static readonly reference = true;
      static get [TypeId](): Codec<any, unknown> {
        const self = this as unknown as new (value: object) => object;
        let codec = codecs.get(self);
        if (codec === undefined) {
          codec = {
            layout: struct.layout,
            toPlain: (value) =>
              value instanceof self ? struct.toPlain(value) : new Refusal(expected),
            fromPlain: (plain) => {
              const value = struct.fromPlain(plain);
              return isStop(value) ? value : new self(value as object);
            },
            same: false,
            source: {
              kind: "class",
              struct: { [TypeId]: struct } as never,
              make: (value) => new self(value),
            },
          };
          codecs.set(self, codec);
        }
        return codec;
      }
      static pipe() {
        // oxlint-disable-next-line prefer-rest-params
        return Pipeable.pipeArguments(this, arguments);
      }
    }
    Object.defineProperty(Struct, "name", { value: name });
    return Struct as never;
  };
