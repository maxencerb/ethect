/**
 * Values to ABI bytes and back, as the arguments of a call are: one tuple of
 * them. Plain functions that return a `Result`: what defines functions, errors
 * and events is built on these.
 *
 * ```text
 * encode   value ── its codec ──▶ plain ABI value ── its layout ──▶ bytes
 * decode   bytes ── its layout ──▶ plain ABI value ── its codec ──▶ value
 * ```
 *
 * They fail with an `AbiError`, or with the `Failure` a type of your own gave
 * (`Abi.mapOrFail`), which {@link fromCodec} unwraps into the error it holds. A
 * function of a type of your own that throws is not caught here: in an effect it
 * is a defect.
 */
import { Effect, Result } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import { failed } from "../../internal/abiError.ts";
import { placeOf } from "../../internal/place.ts";
import type { Value } from "../Abi.ts";
import {
  type Codec,
  codecOf,
  type Component,
  type Failure,
  isFailure,
  isStop,
  isType,
  type Type,
} from "../Type.ts";
import { decode } from "./decode.ts";
import { encode } from "./encode.ts";
import { layoutOf, notAType, reasonAmong } from "./layout.ts";

type Types = ReadonlyArray<Type<any, any>>;

/** What encoding and decoding fail with: an `AbiError`, or the failure of a type of your own. */
export type Failed = AbiError | Failure<unknown>;

/**
 * What a failure of the codec is to its user: an `AbiError`, or the error a type of your own gave.
 */
export const unwrap = (failed: Failed): unknown => (isFailure(failed) ? failed.error : failed);

/** A result of the codec as an effect: the failure of a type of your own is the error it holds. */
export const fromCodec = <A>(result: Result.Result<A, Failed>): Effect.Effect<A, unknown> =>
  Result.isSuccess(result) ? Effect.succeed(result.success) : Effect.fail(unwrap(result.failure));

/**
 * A result of the codec as its user gets it: the failure of a type of your own is the error it
 * holds.
 */
export const resultOf = <A>(result: Result.Result<A, Failed>): Result.Result<A, unknown> =>
  Result.mapError(result, unwrap);

/**
 * {@link fromCodec} of what `run` gives, for a function that is no effect: a function of a type
 * of your own that throws is a defect of the effect, and never thrown by the function.
 */
export const effectOf = <A>(run: () => Result.Result<A, Failed>): Effect.Effect<A, unknown> => {
  let result: Result.Result<A, Failed>;
  try {
    result = run();
  } catch (defect) {
    return Effect.die(defect);
  }
  return fromCodec(result);
};

/** `(address,uint256)`: the types as a function's signature lists them. */
export const signatureOf = (types: Types): string =>
  `(${types.map((type) => layoutOf(type).signature).join(",")})`;

/** What a failure calls the types: the one there is, or all of them as a tuple. */
const named = (types: Types): string =>
  types.length === 1 ? layoutOf(types[0]!).signature : signatureOf(types);

/** One value of the tuple of arguments: its codec, as a component. */
interface Part extends Component {
  readonly codec: Codec<unknown, unknown>;
}

// never asked: the layout refuses what is no type before any value is looked at
const notACodec = { layout: notAType } as Codec<unknown, unknown>;

const partOf = (type: Type<any, any>): Part => {
  const codec = isType(type) ? codecOf(type) : notACodec;
  return { name: undefined, layout: codec.layout, codec };
};

/** The types as the components of the tuple they are encoded as, or why one is no Solidity type. */
const tupleOf = (types: Types): Result.Result<ReadonlyArray<Part>, AbiError> => {
  const parts = types.map(partOf);
  const reason = reasonAmong(parts);
  return reason === undefined ? Result.succeed(parts) : failed("InvalidDefinition", reason);
};

/** `uint256, the second of (address,uint256)`: one of the types, and where it is among them. */
const valueAt = (types: Types, index: number): string =>
  types.length === 1
    ? named(types)
    : `${layoutOf(types[index]!).signature}, ${placeOf(index)} of ${named(types)}`;

/** Values checked against their types: what is left is to write their bytes. */
interface Checked {
  readonly parts: ReadonlyArray<Component>;
  readonly plain: ReadonlyArray<Value>;
}

/** The plain value of each value, with the types as components, or why one is not of its type. */
export const plainOf = (
  types: Types,
  values: ReadonlyArray<unknown>,
): Result.Result<Checked, Failed> => {
  const parts = tupleOf(types);
  if (Result.isFailure(parts)) return Result.fail(parts.failure);
  if (values.length !== types.length) {
    const taken = types.length === 1 ? "1 value" : `${types.length} values`;
    return failed("InvalidValue", `${signatureOf(types)} takes ${taken}, not ${values.length}`);
  }
  const plain: Array<Value> = [];
  for (let index = 0; index < types.length; index++) {
    const value = parts.success[index]!.codec.toPlain(values[index]);
    if (isStop(value)) {
      return isFailure(value)
        ? Result.fail(value)
        : failed(value.tag, `Cannot encode ${valueAt(types, index)}: ${value.message}`);
    }
    plain.push(value);
  }
  return Result.succeed({ parts: parts.success, plain });
};

/** The ABI encoding of values, as the arguments of a call. */
export const encodeParameters = (
  types: Types,
  values: ReadonlyArray<unknown>,
): Result.Result<Uint8Array, Failed> =>
  Result.map(plainOf(types, values), ({ parts, plain }) => encode(parts, plain));

/**
 * The values ABI bytes hold, one per type. Bytes after the last value are ignored. `reads` is how
 * many times over the bytes may be read, when their writer shares fewer than an encoder may.
 */
export const decodeParameters = (
  types: Types,
  data: Uint8Array,
  reads?: number,
): Result.Result<ReadonlyArray<unknown>, Failed> => {
  const parts = tupleOf(types);
  if (Result.isFailure(parts)) return Result.fail(parts.failure);
  const plain = decode(parts.success, data, reads);
  if (Result.isFailure(plain))
    return failed("InvalidData", `Cannot decode ${named(types)}: ${plain.failure}`);
  // a new array, made by the layout decoder: each value takes the place of its plain one
  const values = plain.success as Array<unknown>;
  for (let index = 0; index < types.length; index++) {
    const { codec } = parts.success[index]!;
    if (codec.same) continue;
    const value = codec.fromPlain(values[index] as Value);
    if (isStop(value)) {
      return isFailure(value)
        ? Result.fail(value)
        : // whatever refuses it, what was read is wrong, and no value of the program
          failed("InvalidData", `Cannot decode ${valueAt(types, index)}: ${value.message}`);
    }
    values[index] = value;
  }
  return Result.succeed(values);
};
