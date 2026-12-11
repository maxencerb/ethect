/**
 * Values to ABI bytes and back, as the arguments of a call are: one tuple of
 * them. Plain functions that return a `Result`: what defines functions, errors
 * and events is built on these.
 *
 * ```text
 * encode   value ── its schema ──▶ plain ABI value ── its layout ──▶ bytes
 * decode   bytes ── its layout ──▶ plain ABI value ── its schema ──▶ value
 * ```
 *
 * The types of `Abi` themselves, and what is made of them alone, skip their
 * schema (`direct.ts`): a value one of them refuses still goes through it.
 */
import { Cause, Exit, Result, Schema, type SchemaAST } from "effect";
import { AbiError } from "../../errors/AbiError.ts";
import type { Component, Type, Value } from "../Type.ts";
import { decode } from "./decode.ts";
import { type Direct, directOf, REFUSED, SAME } from "./direct.ts";
import { encode } from "./encode.ts";
import { layoutOf, notAType, reasonAmong } from "./layout.ts";

type Types = ReadonlyArray<Type<any>>;

const fail = (message: string) => Result.fail(new AbiError({ message }));

/** `(address,uint256)`: the types as a function's signature lists them. */
export const signatureOf = (types: Types): string =>
  `(${types.map((type) => layoutOf(type).signature).join(",")})`;

/** What a failure calls the types: the one there is, or all of them as a tuple. */
const named = (types: Types): string =>
  types.length === 1 ? layoutOf(types[0]!).signature : signatureOf(types);

/**
 * What encoding and decoding the values of one type takes, as a component of
 * the tuple they are encoded in: found once, as a schema does not change.
 */
interface Codec extends Component {
  readonly direct: Direct | undefined;
  readonly encode: (value: unknown) => Exit.Exit<unknown, unknown>;
  readonly decode: (plain: unknown) => Exit.Exit<unknown, unknown>;
}

const codecs = new WeakMap<SchemaAST.AST, Codec>();

// never asked: the layout refuses what is no schema before any value is looked at
const refuse = () => Exit.fail("Not a Solidity type");

/** What is no schema. */
const notASchema: Codec = {
  name: undefined,
  layout: notAType,
  direct: undefined,
  encode: refuse,
  decode: refuse,
};

const codecOf = (type: Type<any>): Codec => {
  if (!Schema.isSchema(type)) return notASchema;
  const known = codecs.get(type.ast);
  if (known !== undefined) return known;
  const codec: Codec = {
    name: undefined,
    layout: layoutOf(type),
    direct: directOf(type.ast),
    encode: Schema.encodeUnknownExit(type),
    decode: Schema.decodeUnknownExit(type),
  };
  codecs.set(type.ast, codec);
  return codec;
};

/** The types as the components of the tuple they are encoded as, or why one is no Solidity type. */
const tupleOf = (types: Types): Result.Result<ReadonlyArray<Codec>, AbiError> => {
  const components = types.map(codecOf);
  const reason = reasonAmong(components);
  return reason === undefined ? Result.succeed(components) : fail(reason);
};

/** What a schema refused a value for: its issue, or what a transformation threw. */
const reasonOf = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};

/** `uint256, value 1 of (address,uint256)`: one of the types, and where it is among them. */
const valueAt = (types: Types, index: number): string =>
  types.length === 1
    ? named(types)
    : `${layoutOf(types[index]!).signature}, value ${index} of ${named(types)}`;

/** The plain value of a value without its schema, or `REFUSED`. What throws as it is read, a getter, is the schema's to word. */
const directly = ({ direct }: Codec, value: unknown): Value | typeof REFUSED => {
  if (direct === undefined) return REFUSED;
  try {
    return direct.toPlain(value);
  } catch {
    return REFUSED;
  }
};

/** The ABI encoding of values, as the arguments of a call. */
export const encodeParameters = (
  types: Types,
  values: ReadonlyArray<unknown>,
): Result.Result<Uint8Array, AbiError> => {
  const components = tupleOf(types);
  if (Result.isFailure(components)) return Result.fail(components.failure);
  if (values.length !== types.length) {
    const taken = types.length === 1 ? "1 value" : `${types.length} values`;
    return fail(`${signatureOf(types)} takes ${taken}, not ${values.length}`);
  }
  const plain: Array<Value> = [];
  for (let index = 0; index < types.length; index++) {
    const codec = components.success[index]!;
    const value = directly(codec, values[index]);
    if (value !== REFUSED) {
      plain.push(value);
      continue;
    }
    const exit = codec.encode(values[index]);
    if (Exit.isFailure(exit)) {
      return fail(`Cannot encode ${valueAt(types, index)}: ${reasonOf(exit.cause)}`);
    }
    plain.push(exit.value as Value);
  }
  return Result.succeed(encode(components.success, plain));
};

/** The values ABI bytes hold, one per type. Bytes after the last value are ignored. */
export const decodeParameters = (
  types: Types,
  data: Uint8Array,
): Result.Result<ReadonlyArray<unknown>, AbiError> => {
  const components = tupleOf(types);
  if (Result.isFailure(components)) return Result.fail(components.failure);
  const plain = decode(components.success, data);
  if (Result.isFailure(plain)) return fail(`Cannot decode ${named(types)}: ${plain.failure}`);
  // a new array, made by the layout decoder: each value takes the place of its plain one
  const values = plain.success as Array<unknown>;
  for (let index = 0; index < types.length; index++) {
    const { direct, decode } = components.success[index]!;
    if (direct !== undefined) {
      if (direct.fromPlain !== SAME) values[index] = direct.fromPlain(values[index] as Value);
      continue;
    }
    const exit = decode(values[index]);
    if (Exit.isFailure(exit)) {
      return fail(`Cannot decode ${valueAt(types, index)}: ${reasonOf(exit.cause)}`);
    }
    values[index] = exit.value;
  }
  return Result.succeed(values);
};
