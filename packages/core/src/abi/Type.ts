/**
 * What a Solidity type is: a codec from the value a program uses to the plain
 * ABI value, with how that value is laid out in ABI bytes. No Schema: the
 * Schema of a type is built when it is asked for, by `Abi.schema`.
 */
import { Pipeable } from "effect";
import type { Reference, Type, Value } from "./Abi.ts";

// The four types a program names are declared in the file of their module, `Abi`: a
// declaration names a type through the file that declares it.
export type { Indexed, Reference, Type, Value } from "./Abi.ts";

/** The key under which a type holds its codec. */
export const TypeId = "~@ethect/core/Abi/Type";

/**
 * The mark of a {@link Stop}. A key, and not the class: a type of a second copy of this package has
 * a class of its own, and what it refuses would be encoded as a value.
 */
const StopId = /* @__PURE__ */ Symbol.for("@ethect/core/Abi/Stop");

/**
 * What a codec gives in place of a value: a refusal, which encoding and decoding fail with as
 * an `AbiError`, or the failure of a type of your own (`Abi.mapOrFail`), which they fail with
 * as it is. One mark on both, so that a codec asks one question of what it gets.
 */
abstract class Stop {
  readonly [StopId] = true;
}

/**
 * Why a value is not one of a type: what the failure says, and where in the
 * value, as Schema writes it (`["orders"][1]`).
 */
export class Refusal extends Stop {
  readonly reason: string;
  readonly path: Array<string | number>;
  constructor(reason: string, path: Array<string | number> = []) {
    super();
    this.reason = reason;
    this.path = path;
  }
  get message(): string {
    if (this.path.length === 0) return this.reason;
    const where = this.path
      .map((at) => (typeof at === "number" ? `[${at}]` : `[${JSON.stringify(at)}]`))
      .join("");
    return `${this.reason}\n  at ${where}`;
  }
}

/** The error a function of `Abi.mapOrFail` gave: encoding or decoding fails with it, as it is. */
export class Failure<out E> extends Stop {
  readonly error: E;
  constructor(error: E) {
    super();
    this.error = error;
  }
}

/** Whether a codec gave no value: a refusal, or the failure of a type of your own. */
export const isStop = (value: unknown): value is Refusal | Failure<unknown> =>
  typeof value === "object" && value !== null && StopId in value;

/** Whether it is the failure of a type of your own. */
export const isFailure = (value: unknown): value is Failure<unknown> =>
  isStop(value) && "error" in value;

/**
 * The same stop, one level further out: `at` is where it was in the value around it. A
 * refusal says where; the failure of a type of your own is the error it is, wherever it was.
 */
export const within = <S extends Refusal | Failure<unknown>>(stop: S, at: string | number): S => {
  if (!isFailure(stop)) stop.path.unshift(at);
  return stop;
};

/**
 * Where a type comes from: what `Abi.schema` reads to build its Schema, and `TypedData.make` to
 * name its types. A codec never reads it.
 */
export type Source =
  | { readonly kind: "elementary" }
  /** `name`: a struct of `TypedData.make`, which EIP-712 writes under its name. */
  | {
      readonly kind: "struct";
      readonly fields: { readonly [name: string]: Type<any, any> };
      readonly name?: string;
    }
  | { readonly kind: "tuple"; readonly items: ReadonlyArray<Type<any, any>> }
  | {
      readonly kind: "array";
      readonly item: Type<any, any>;
      readonly length: number | undefined;
    }
  /** `Abi.map`: total functions. `Abi.mapOrFail`: functions that give a `Result`. */
  | {
      readonly kind: "map";
      readonly from: Type<any, any>;
      readonly decode: (value: any) => unknown;
      readonly encode: (value: any) => unknown;
      readonly fails: boolean;
    }
  | {
      readonly kind: "class";
      readonly struct: Type<any, any>;
      readonly make: (value: any) => unknown;
    }
  /** `Abi.oneOf`: its Schema is the first type's, which it encodes with. */
  | { readonly kind: "oneOf"; readonly types: ReadonlyArray<Type<any, any>> }
  /** A Schema a program made of a type's Schema: `Abi.fromSchema`. */
  | { readonly kind: "schema"; readonly schema: unknown }
  | { readonly kind: "invalid" };

/**
 * A type's values to plain ABI values and back. `E` is what a type of your own fails with
 * (`Abi.mapOrFail`): `never` for every type `Abi` gives.
 */
export interface Codec<out T, out E = never> {
  readonly layout: Layout;
  /** The plain value of a value, checked, or why it is no value of the type. */
  readonly toPlain: (value: unknown) => Value | Refusal | Failure<E>;
  /**
   * The value of a plain value the layout decoder read, or why it is none. It
   * may change the plain value in place: it is new.
   */
  readonly fromPlain: (plain: Value) => T | Refusal | Failure<E>;
  /** `fromPlain` gives the plain value as it is: nothing to do after the layout decoder. */
  readonly same: boolean;
  readonly source: Source;
}

const proto: Pipeable.Pipeable = {
  pipe() {
    // oxlint-disable-next-line prefer-rest-params
    return Pipeable.pipeArguments(this, arguments);
  },
};

/** A type of its codec. */
export const make = <T, E = never>(codec: Codec<T, E>): Type<T, E> => {
  const type = Object.create(proto) as { [TypeId]: Codec<T, E> };
  type[TypeId] = codec;
  return type as Type<T, E>;
};

/** Whether a value is a type: one `Abi` made, or one built on them. */
export const isType = (u: unknown): u is Type<any, any> =>
  (typeof u === "object" || typeof u === "function") && u !== null && TypeId in u;

/** The codec of a type. */
export const codecOf = <T, E>(type: Type<T, E>): Codec<T, E> => type[TypeId];

/**
 * Marks one of `Abi`'s own types as a reference type, for the type checker and when a program runs.
 */
export const reference = <T, E>(type: Type<T, E>): Reference<T, E> =>
  Object.assign(type, { reference: true as const });

/** One value of a tuple or of a struct: a struct names its own. */
export interface Component {
  readonly name: string | undefined;
  readonly layout: Layout;
}

/** What every layout says, whatever the type. */
interface Laid {
  /** `"uint256"`, `"(address,uint256)[]"` */
  readonly signature: string;
  readonly dynamic: boolean;
  /**
   * The bytes a value takes among the heads: all of it when the type is static, its offset
   * otherwise.
   */
  readonly headSize: number;
  readonly components?: ReadonlyArray<Component>;
  /** `Abi.oneOf`: the layouts of its types, in the order they are tried. */
  readonly among?: ReadonlyArray<Layout>;
  /**
   * `Abi.oneOf`: how its value is read, given how a value is read in its place with a layout.
   * Its layout is otherwise the first type's, which a value is written with.
   */
  readonly pick?: Pick;
}

/** How a value is read in its place, given how a value is read with a layout. */
export type Pick = <R extends Reading>(
  reading: R,
  start: number,
  head: number,
  readAt: (reading: R, start: number, head: number, layout: Layout) => Value,
) => Value;

/** Why a decoding stopped: `Abi.oneOf` tries its next type from there. */
export interface Reading {
  /** Why the bytes are not an encoding, once they are found not to be. */
  failure: string | undefined;
}

/**
 * How a type is laid out in ABI bytes.
 *
 * `kind` says how the plain value is written: an integer is a `bigint`, an
 * address and bytes are hex, a tuple is an array and a struct an object.
 */
export type Layout =
  | (Laid & { readonly kind: "address" | "bool" | "bytes" | "string" })
  | (Laid & { readonly kind: "uint" | "int"; readonly bits: number })
  | (Laid & { readonly kind: "fixedBytes"; readonly size: number })
  /** `length` is absent for `T[]`. */
  | (Laid & { readonly kind: "array"; readonly item: Layout; readonly length: number | undefined })
  | (Laid & { readonly kind: "tuple"; readonly components: ReadonlyArray<Component> })
  /** Not a Solidity type: every use of it fails with `reason`. */
  | (Laid & { readonly kind: "invalid"; readonly reason: string });

export { layoutOf } from "./codec/layout.ts";
