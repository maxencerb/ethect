/**
 * Proposed versions of ethect's ABI paths, built from the same internal pieces
 * of `packages/core/dist`, to measure a fix before it is made. Each one gives
 * what the code it stands for gives: the groups check it with `same`.
 *
 * What changes, against `src/abi/codec/parameters.ts` and the definitions:
 *
 * 1. Decoding skips the Schema for the types of `Abi` whose plain value already
 *    is their value: the layout decoder has checked every bit a Schema check
 *    would (padding, sign, lowercase hex, lengths). `uint8`…`uint48` and
 *    `int8`…`int48` become a `number` with `Number`. Any other schema (a
 *    transformation, a class, a check of the program's own) goes through the
 *    Schema as before.
 * 2. Encoding checks those same types by hand (`toPlain`, one switch over the
 *    layout), with the same conditions as their Schema. A value the hand check
 *    refuses goes through the Schema, so a failure has the same message.
 * 3. What depends only on the types is computed once per types array: the
 *    components, and the Schema decoder and encoder of each type.
 * 4. Logs: the topics are read into one buffer without joining hex strings,
 *    events are looked up by topic, and the fields go into one object.
 *
 * It was written when a type of `Abi` was its own Schema. A type is a codec now, which does
 * 1 and 2 itself: this works on the Schema of each type, `Abi.schema(type)`, which is what the
 * package encoded and decoded with then.
 */
import { Cause, Exit, Result, Schema, SchemaAST } from "effect";
import * as Encoding from "effect/encoding/Hex";
import type { Abi } from "@ethect/core";
import { decode } from "../../../../core/dist/abi/codec/decode.mjs";
import { encode } from "../../../../core/dist/abi/codec/encode.mjs";
import { componentsOf, layoutOf, reasonAmong } from "../../../../core/dist/abi/codec/layout.mjs";
import { signatureOf } from "../../../../core/dist/abi/codec/parameters.mjs";
import { AbiError } from "../../../../core/dist/errors/AbiError.mjs";
import { definitionOf as errorOf } from "../../../../core/dist/contract/internal/error.mjs";
import { definitionOf as eventOf } from "../../../../core/dist/contract/internal/event.mjs";
import {
  plain as plainRevert,
  unknown as unknownRevert,
} from "../../../../core/dist/contract/internal/revert.mjs";
import { TypeId as FnTypeId } from "../../../../core/dist/contract/internal/function.mjs";
import { Abi as AbiModule } from "@ethect/core";

type Type = Abi.Type<any, any>;
type Types = ReadonlyArray<Type>;
type Value = Abi.Value;
type Component = { readonly name: string | undefined; readonly layout: any };

/** What the Schema of a type is annotated with: the type. */
const ANNOTATION = "@ethect/core/Abi/Type";
/** Where a type keeps its codec, whose source says what it is built of. */
const TYPE_ID = "~@ethect/core/Abi/Type";

/**
 * The elementary types of `Abi`, by their codec. `Abi.indexed(type)` is a new type with the same
 * codec: its Schema is built again, and is not the one of the type it marks.
 */
const originals = new Map<unknown, Type>();

/** The Schema of a type, which the package encoded and decoded with when this was written. */
const schemaOf = (type: Type): Schema.Codec<unknown, unknown> =>
  AbiModule.schema(originals.get((type as any)[TYPE_ID]) ?? type);

// ------------------------------------------------------------------ what a type is

const identity = (value: unknown) => value;
/** A type whose plain value is its value. */
const SAME = identity;
/** A value the hand check refuses: the Schema decides, and words the failure. */
const REFUSED = Symbol("refused");

type Decoder = (plain: any) => unknown;

// The elementary types of Abi, by their AST: what a struct, a tuple or an array holds is found by it.
const NARROW = new Set(["8", "16", "24", "32", "40", "48"]);
const elementary = new Map<SchemaAST.AST, { readonly narrow: boolean; readonly layout: any }>();
for (const [name, type] of Object.entries(AbiModule)) {
  if (typeof type !== "object" || type === null || !(TYPE_ID in type)) continue;
  const layout = layoutOf(type as Type);
  if (layout.kind === "invalid" || layout.kind === "array" || layout.kind === "tuple") continue;
  const bits = /^u?int(\d+)$/.exec(name)?.[1];
  originals.set((type as any)[TYPE_ID], type as Type);
  elementary.set(schemaOf(type as Type).ast, {
    narrow: bits !== undefined && NARROW.has(bits),
    layout,
  });
}

/** A struct, a tuple or an array of `Abi`, as the type its Schema is annotated with says. */
const markOf = (ast: SchemaAST.AST) => {
  const type = ast.annotations?.[ANNOTATION] as
    | {
        readonly [TYPE_ID]: {
          readonly source: { readonly kind: string; readonly length?: number };
        };
      }
    | undefined;
  const source = type?.[TYPE_ID].source;
  return source !== undefined && ["struct", "tuple", "array"].includes(source.kind)
    ? { kind: "parts", length: source.length }
    : undefined;
};

/** Whether the AST is a struct, a tuple or an array of `Abi`, with no check or transformation the program added. */
const partsOf = (ast: SchemaAST.AST) => {
  if (ast.encoding !== undefined || ast.context?.isOptional === true) return undefined;
  const mark = markOf(ast);
  if (mark?.kind !== "parts") return undefined;
  const checks = ast.checks?.length ?? 0;
  // a fixed array has one check, its length, which the layout decoder enforces
  if (checks > (mark.length !== undefined ? 1 : 0)) return undefined;
  return mark;
};

const decoders = new WeakMap<SchemaAST.AST, Decoder | null>();

/** How the plain value of a type becomes its value without a Schema, or `null` when only the Schema knows. */
const decoderOf = (ast: SchemaAST.AST): Decoder | null => {
  const known = decoders.get(ast);
  if (known !== undefined) return known;
  const made = makeDecoder(ast);
  decoders.set(ast, made);
  return made;
};

const makeDecoder = (ast: SchemaAST.AST): Decoder | null => {
  const base = elementary.get(ast);
  if (base !== undefined) return base.narrow ? Number : SAME;
  const mark = partsOf(ast);
  if (mark === undefined) return null;
  if (SchemaAST.isObjects(ast)) {
    if (ast.indexSignatures.length > 0) return null;
    const fields = ast.propertySignatures.map(
      ({ name, type }) => [name as string, decoderOf(type)] as const,
    );
    if (fields.some(([, each]) => each === null)) return null;
    const changed = fields.filter(([, each]) => each !== SAME) as ReadonlyArray<
      readonly [string, Decoder]
    >;
    if (changed.length === 0) return SAME;
    const names = changed.map(([name]) => name);
    const each = changed.map(([, decoder]) => decoder);
    // the plain object is new, made by the layout decoder: it is changed in place
    return (value: Record<string, unknown>) => {
      for (let index = 0; index < names.length; index++)
        value[names[index]!] = each[index]!(value[names[index]!]);
      return value;
    };
  }
  if (SchemaAST.isArrays(ast)) {
    const [item, ...others] = ast.rest;
    if (item !== undefined) {
      if (others.length > 0 || ast.elements.length > 0) return null;
      const each = decoderOf(item);
      if (each === null) return null;
      if (each === SAME) return SAME;
      return (value: Array<unknown>) => {
        for (let index = 0; index < value.length; index++) value[index] = each(value[index]);
        return value;
      };
    }
    const elements = ast.elements.map(decoderOf);
    if (elements.some((each) => each === null)) return null;
    if (elements.every((each) => each === SAME)) return SAME;
    return (value: Array<unknown>) => {
      for (let index = 0; index < value.length; index++)
        value[index] = elements[index]!(value[index]);
      return value;
    };
  }
  return null;
};

/** Whether a type is made of `Abi`'s own types alone, with no check or transformation of the program's: `toPlain` checks its values. */
const own = new WeakMap<SchemaAST.AST, boolean>();
const isOwn = (ast: SchemaAST.AST): boolean => {
  const known = own.get(ast);
  if (known !== undefined) return known;
  let made = elementary.has(ast);
  if (!made && partsOf(ast) !== undefined) {
    if (SchemaAST.isObjects(ast)) {
      made =
        ast.indexSignatures.length === 0 && ast.propertySignatures.every(({ type }) => isOwn(type));
    } else if (SchemaAST.isArrays(ast)) {
      const [item, ...others] = ast.rest;
      made =
        item !== undefined
          ? others.length === 0 && ast.elements.length === 0 && isOwn(item)
          : ast.elements.every(isOwn);
    }
  }
  own.set(ast, made);
  return made;
};

// What each digit is worth, 255 for what is no digit.
const DIGITS = (() => {
  const codes = new Uint8Array(128).fill(255);
  for (let digit = 0; digit < 10; digit++) codes[48 + digit] = digit;
  for (let letter = 0; letter < 6; letter++) codes[65 + letter] = codes[97 + letter] = 10 + letter;
  return codes;
})();

/** `0x` and hex digits after it, lowercase only when `lower`: the patterns of `address`, `bytes` and `bytesN`. */
const isHex = (value: string, lower: boolean): boolean => {
  if (value.charCodeAt(0) !== 48 || value.charCodeAt(1) !== 120) return false;
  for (let index = 2; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code > 127 || DIGITS[code]! > 15 || (lower && code >= 65 && code <= 70)) return false;
  }
  return true;
};

const bounds = new Map<string, readonly [bigint, bigint, number, number]>();
const boundsOf = (signed: boolean, bits: number) => {
  const key = `${signed}${bits}`;
  const known = bounds.get(key);
  if (known !== undefined) return known;
  const size = BigInt(bits);
  const min = signed ? -(2n ** (size - 1n)) : 0n;
  const max = signed ? 2n ** (size - 1n) - 1n : 2n ** size - 1n;
  const made = [min, max, Number(min), Number(max)] as const;
  bounds.set(key, made);
  return made;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The plain value of a value of one of `Abi`'s own types, checked as its Schema
 * checks it, or `REFUSED`. Up to 48 bits an integer is a `number`, as `Abi`
 * types it, and becomes a `bigint`.
 */
const toPlain = (layout: any, value: unknown): unknown => {
  switch (layout.kind) {
    case "uint":
    case "int": {
      const [min, max, low, high] = boundsOf(layout.kind === "int", layout.bits);
      if (layout.bits <= 48) {
        return typeof value === "number" && Number.isInteger(value) && value >= low && value <= high
          ? BigInt(value)
          : REFUSED;
      }
      return typeof value === "bigint" && value >= min && value <= max ? value : REFUSED;
    }
    case "address":
      return typeof value === "string" && value.length === 42 && isHex(value, true)
        ? value
        : REFUSED;
    case "bool":
      return typeof value === "boolean" ? value : REFUSED;
    case "string":
      return typeof value === "string" ? value : REFUSED;
    case "bytes":
      return typeof value === "string" && value.length % 2 === 0 && isHex(value, false)
        ? value
        : REFUSED;
    case "fixedBytes":
      return typeof value === "string" &&
        value.length === 2 + layout.size * 2 &&
        isHex(value, false)
        ? value
        : REFUSED;
    case "tuple": {
      const components = layout.components as ReadonlyArray<Component>;
      if (components[0]?.name !== undefined) {
        if (!isRecord(value)) return REFUSED;
        const out: Record<string, unknown> = {};
        for (let index = 0; index < components.length; index++) {
          const { name, layout: inner } = components[index]!;
          const part = toPlain(inner, value[name!]);
          if (part === REFUSED) return REFUSED;
          out[name!] = part;
        }
        return out;
      }
      if (!Array.isArray(value) || value.length !== components.length) return REFUSED;
      const out = new Array(components.length);
      for (let index = 0; index < components.length; index++) {
        const part = toPlain(components[index]!.layout, value[index]);
        if (part === REFUSED) return REFUSED;
        out[index] = part;
      }
      return out;
    }
    case "array": {
      if (!Array.isArray(value) || (layout.length !== undefined && value.length !== layout.length))
        return REFUSED;
      const out = new Array(value.length);
      for (let index = 0; index < value.length; index++) {
        const part = toPlain(layout.item, value[index]);
        if (part === REFUSED) return REFUSED;
        out[index] = part;
      }
      return out;
    }
    default:
      return REFUSED;
  }
};

// ------------------------------------------------------------------ parameters, as in parameters.ts

/**
 * While set, the Schema decides for every type, as it does now: what is left
 * of a proposal is then what it caches and the plumbing around the values. It
 * tells the share of the Schema from the rest.
 */
let schemaOnly = false;
export const schemaOnlyVariant =
  <A extends Array<any>, R>(fn: (...args: A) => R) =>
  (...args: A): R => {
    schemaOnly = true;
    try {
      return fn(...args);
    } finally {
      schemaOnly = false;
    }
  };

const fail = (message: string) => Result.fail(new AbiError({ message }));

const named = (types: Types): string =>
  types.length === 1 ? layoutOf(types[0]!).signature : signatureOf(types);

const reasonOf = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};

const valueAt = (types: Types, index: number): string =>
  types.length === 1
    ? named(types)
    : `${layoutOf(types[index]!).signature}, value ${index} of ${named(types)}`;

/** What depends on the types alone, kept by the array of them: a definition's never changes. */
interface Prepared {
  readonly components: Result.Result<ReadonlyArray<Component>, AbiError>;
  readonly decoders: ReadonlyArray<Decoder | null>;
  /** The layout of each type that is one of `Abi`'s own, which `toPlain` checks; `undefined` for the others. */
  readonly checked: ReadonlyArray<any>;
  readonly schemaDecode: Array<((u: unknown) => Exit.Exit<unknown, unknown>) | undefined>;
  readonly schemaEncode: Array<((u: unknown) => Exit.Exit<unknown, unknown>) | undefined>;
}
const prepared = new WeakMap<Types, Prepared>();
const prepare = (types: Types): Prepared => {
  const known = prepared.get(types);
  if (known !== undefined) return known;
  const components = componentsOf(types);
  const reason = reasonAmong(components);
  const made: Prepared = {
    components: reason === undefined ? Result.succeed(components) : fail(reason),
    decoders: types.map((type) => decoderOf(schemaOf(type).ast)),
    checked: types.map((type) => (isOwn(schemaOf(type).ast) ? layoutOf(type) : undefined)),
    schemaDecode: [],
    schemaEncode: [],
  };
  prepared.set(types, made);
  return made;
};

export const encodeParameters = (
  types: Types,
  values: ReadonlyArray<unknown>,
): Result.Result<Uint8Array, AbiError> => {
  const ready = prepare(types);
  if (Result.isFailure(ready.components)) return Result.fail(ready.components.failure);
  if (values.length !== types.length) {
    const taken = types.length === 1 ? "1 value" : `${types.length} values`;
    return fail(`${signatureOf(types)} takes ${taken}, not ${values.length}`);
  }
  const plain: Array<Value> = new Array(types.length);
  for (let index = 0; index < types.length; index++) {
    const layout = schemaOnly ? undefined : ready.checked[index];
    if (layout !== undefined) {
      const encoded = toPlain(layout, values[index]);
      if (encoded !== REFUSED) {
        plain[index] = encoded as Value;
        continue;
      }
    }
    const schema = (ready.schemaEncode[index] ??= Schema.encodeUnknownExit(
      schemaOf(types[index]!),
    ) as never);
    const exit = schema(values[index]);
    if (Exit.isFailure(exit))
      return fail(`Cannot encode ${valueAt(types, index)}: ${reasonOf(exit.cause)}`);
    plain[index] = exit.value as Value;
  }
  return Result.succeed(encode(ready.components.success, plain));
};

export const decodeParameters = (
  types: Types,
  data: Uint8Array,
): Result.Result<ReadonlyArray<unknown>, AbiError> => {
  const ready = prepare(types);
  if (Result.isFailure(ready.components)) return Result.fail(ready.components.failure);
  const plain = decode(ready.components.success, data);
  if (Result.isFailure(plain)) return fail(`Cannot decode ${named(types)}: ${plain.failure}`);
  // a new array, made by the layout decoder: its values are replaced in place
  const values = plain.success as Array<unknown>;
  for (let index = 0; index < types.length; index++) {
    const fast = schemaOnly ? null : ready.decoders[index];
    if (fast === SAME) continue;
    if (fast != null) {
      values[index] = fast(values[index]);
      continue;
    }
    const schema = (ready.schemaDecode[index] ??= Schema.decodeUnknownExit(
      schemaOf(types[index]!),
    ) as never);
    const exit = schema(values[index]);
    if (Exit.isFailure(exit))
      return fail(`Cannot decode ${valueAt(types, index)}: ${reasonOf(exit.cause)}`);
    values[index] = exit.value;
  }
  return Result.succeed(values);
};

// ------------------------------------------------------------------ hex

const toBytes = (hex: string): Result.Result<Uint8Array, AbiError> =>
  hex.length % 2 === 0 && hex.startsWith("0x")
    ? Result.mapError(
        Encoding.decode(hex.slice(2)),
        () => new AbiError({ message: `Expected a 0x-prefixed hex string, got ${hex}` }),
      )
    : Result.fail(new AbiError({ message: `Expected whole bytes of hex, got ${hex}` }));

// ------------------------------------------------------------------ functions, as in contract/internal/function.ts

const of = <A>(fn: { readonly name: string }, result: Result.Result<A, AbiError>) =>
  Result.isSuccess(result)
    ? result
    : Result.fail(new AbiError({ message: `${fn.name}: ${result.failure.message}` }));

export const encodeInput = (
  fn: any,
  args: ReadonlyArray<unknown>,
): Result.Result<string, AbiError> => {
  const bytes = encodeParameters(fn[FnTypeId].inputs, args);
  return of(
    fn,
    Result.isSuccess(bytes)
      ? Result.succeed(`${fn.selector}${Encoding.encode(bytes.success)}`)
      : Result.fail(bytes.failure),
  );
};

export const decodeOutput = (
  fn: any,
  data: string,
  to?: string,
): Result.Result<unknown, AbiError> => {
  const { types, result, refused } = fn[FnTypeId].outputs;
  if (refused !== undefined) return of(fn, Result.fail(refused));
  if (types.length === 0) return Result.succeed(undefined);
  if (data === "0x") {
    const where = to ?? "the address called";
    return of(fn, fail(`it returned no data: there may be no contract at ${where}`));
  }
  const bytes = toBytes(data);
  if (Result.isFailure(bytes)) return of(fn, bytes);
  const values = decodeParameters(types, bytes.success);
  return of(fn, Result.isSuccess(values) ? Result.succeed(result(values.success)) : values);
};

// ------------------------------------------------------------------ logs, as in contract/internal/event.ts

const HEX_CODES = (() => {
  const codes = new Uint8Array(128).fill(255);
  for (let digit = 0; digit < 10; digit++) codes[48 + digit] = digit;
  for (let letter = 0; letter < 6; letter++) codes[65 + letter] = codes[97 + letter] = 10 + letter;
  return codes;
})();

/** The topics after the first, as the bytes of their words one after the other. `undefined` when one is not 32 bytes of hex. */
const topicBytes = (topics: ReadonlyArray<string>): Uint8Array | undefined => {
  const out = new Uint8Array((topics.length - 1) * 32);
  for (let topic = 1; topic < topics.length; topic++) {
    const hex = topics[topic]!;
    if (hex.length !== 66 || hex.charCodeAt(0) !== 48 || hex.charCodeAt(1) !== 120)
      return undefined;
    const at = (topic - 1) * 32;
    for (let index = 0; index < 32; index++) {
      const high = HEX_CODES[hex.charCodeAt(2 + index * 2)] ?? 255;
      const low = HEX_CODES[hex.charCodeAt(3 + index * 2)] ?? 255;
      if ((high | low) > 15) return undefined;
      out[at + index] = (high << 4) | low;
    }
  }
  return out;
};

type Candidate = readonly [place: number, Event: new (value: object) => object, definition: any];

export const decodeEvents = (
  events: ReadonlyArray<unknown>,
  logs: ReadonlyArray<any>,
): Array<object> => {
  const byTopic = new Map<string, Array<Candidate>>();
  for (let place = 0; place < events.length; place++) {
    const event = events[place];
    const definition = eventOf(event);
    if (definition === undefined) continue;
    const candidates = byTopic.get(definition.topic) ?? [];
    candidates.push([place, event as Candidate[1], definition]);
    byTopic.set(definition.topic, candidates);
  }
  const decoded: Array<object> = [];
  for (const log of logs) {
    const candidates = byTopic.get(log.topics[0]);
    if (candidates === undefined) continue;
    const { blockHash, blockNumber, transactionHash, logIndex } = log;
    if (blockHash === null || blockNumber === null || transactionHash === null || logIndex === null)
      continue;
    for (const [, Event, definition] of candidates) {
      const { indexed, data, refused } = definition;
      if (refused !== undefined || indexed.names.length !== log.topics.length - 1) continue;
      const topics = topicBytes(log.topics);
      if (topics === undefined) continue;
      const indexedValues = decodeParameters(indexed.types, topics);
      if (Result.isFailure(indexedValues)) continue;
      const body = toBytes(log.data);
      if (Result.isFailure(body)) continue;
      const dataValues = decodeParameters(data.types, body.success);
      if (Result.isFailure(dataValues)) continue;
      const fields: Record<string, unknown> = {};
      for (let index = 0; index < indexed.names.length; index++)
        fields[indexed.names[index]] = indexedValues.success[index];
      for (let index = 0; index < data.names.length; index++)
        fields[data.names[index]] = dataValues.success[index];
      fields.log = {
        ...log,
        blockHash,
        blockNumber,
        transactionHash,
        logIndex,
        removed: log.removed ?? false,
      };
      decoded.push(new Event(fields));
      break;
    }
  }
  return decoded;
};

// ------------------------------------------------------------------ reverts, as in contract/internal/error.ts

/**
 * `noStack` measures what the error costs without the stack trace its class
 * captures: a change of behaviour, shown to size it, not proposed as is.
 */
export const decodeError = (
  errors: ReadonlyArray<new (value: any) => unknown>,
  hex: string,
  noStack = false,
): unknown => {
  const data = hex as `0x${string}`;
  const bytes = toBytes(data);
  if (Result.isFailure(bytes) || bytes.success.length < 4) return unknownRevert(data);
  const selector = data.slice(0, 10).toLowerCase();
  const body = bytes.success.subarray(4);
  for (const error of errors) {
    const definition = errorOf(error);
    if (definition?.selector !== selector) continue;
    const values = decodeParameters(definition.fields.types, body);
    if (Result.isFailure(values)) return unknownRevert(data);
    const fields: Record<string, unknown> = {};
    const names = definition.fields.names;
    for (let index = 0; index < names.length; index++)
      fields[names[index]!] = values.success[index];
    if (!noStack) return new error(fields);
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 0;
    try {
      return new error(fields);
    } finally {
      Error.stackTraceLimit = limit;
    }
  }
  return plainRevert(selector as `0x${string}`, body) ?? unknownRevert(data);
};
