/**
 * What a function holds beyond its name: the types of its arguments, of what
 * it returns, and its errors. Plain functions that return a `Result`: a call
 * is encoded and its answer decoded with these.
 */
import { type Effect, Result } from "effect";
import type { Request } from "../../call/Call.ts";
import type { Sink, TimeToLive } from "../../call/cache/configuration.ts";
import type { Transport } from "../../transport/service.ts";
import { bytesOf } from "../../abi/codec/hex.ts";
import { decodeParameters, encodeParameters, type Failed } from "../../abi/codec/parameters.ts";
import type { Type } from "../../abi/Type.ts";
import type { Fields as Written } from "../../abi/types/struct.ts";
import { AbiError } from "../../errors/AbiError.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Err from "../Err.ts";
import type * as Fn from "../Fn.ts";
import { fieldsOf, named, refusalOf, valuesOf } from "./fields.ts";
import type { Signature } from "./signature.ts";

/** The key under which a function holds its definition. */
export const TypeId = "~@ethect/core/Fn";

/** What a function returns: the types, in order, and what a call gives from their values. */
export interface Outputs<out F = unknown> {
  readonly types: ReadonlyArray<Type<any, F>>;
  /** Nothing, the one value there is, or all of them by name. */
  readonly result: (values: ReadonlyArray<unknown>) => unknown;
  /** The values a result is made of, in order: `result` the other way. */
  readonly values: (result: unknown) => ReadonlyArray<unknown>;
  /** The names of several values: a failure says which one is refused. */
  readonly names?: ReadonlyArray<string>;
  /** Why they are not what a function returns, when they are not. */
  readonly refused: AbiError | undefined;
  /**
   * What a call that returned no bytes says to `Tx.simulate`, for a function that some contracts
   * write with nothing to return: `true` for `transfer`, `approve` and `transferFrom` of ERC-20.
   * An address with no code answers the same, and `Tx.simulate` alone asks for the code: the
   * decoders read no bytes as no answer.
   */
  readonly empty?: unknown;
  /**
   * How the bytes a read keeps are decoded, when not by `types`: `Fn.optional` reads `0x` as
   * `None`, `Fn.firstOf` decodes with the function that answered.
   */
  readonly decode?: (
    data: Hex.Hex,
    to: Address.Address | undefined,
  ) => Result.Result<unknown, Failed>;
  /** The bytes of a result, where `decode` says how they are read. */
  readonly encode?: (result: unknown) => Result.Result<Hex.Hex, Failed>;
}

/**
 * How a read of a function asks the node, when not with its request as it is: `Fn.optional`
 * takes a revert with no data for an answer of no bytes, `Fn.firstOf` asks several functions.
 * Given the request of the read, how a request leaves, and the memory the read goes through,
 * none past the cache. It gives the bytes the function's outputs decode, or fails as `sink`
 * does. The read path calls it without knowing what made it: a program that does not import
 * `Fn.optional` or `Fn.firstOf` ships neither.
 */
export type Ask = (
  request: Request,
  sink: Sink,
  memory: Remembering | undefined,
) => Effect.Effect<Hex.Hex, unknown, Transport>;

/** What a definition's `ask` sees of the memory a read goes through: what it may hold. */
export interface Remembering {
  readonly cache: { readonly capacity: number };
}

/**
 * What a read of `fn` asks the node: its request as it is, or as `fn` says, through `memory`.
 * No function, as raw bytes have none: the request as it is.
 */
export const asked = (
  fn: Fn.Any | undefined,
  request: Request,
  sink: Sink,
  memory: Remembering | undefined,
): ReturnType<Sink> =>
  (fn?.[TypeId].ask?.(request, sink, memory) ?? sink(request)) as ReturnType<Sink>;

/**
 * What a definition says of its reads: how long an answer holds (`cache`), the most gas one
 * call takes (`gas`), and that a nonpayable function leaves nothing behind (`sideEffects`).
 * Plain data, made once with the function and frozen: its identity is that of the memory of
 * the function's answers, so a copy that only adds errors keeps it, and `Fn.rules` makes
 * another.
 */
export interface Rules {
  readonly cache?:
    | {
        readonly capacity?: number | undefined;
        readonly timeToLive?: unknown;
      }
    | undefined;
  /** A weight on its request, which the batching reader counts against `maxGas`. */
  readonly gas?: bigint | undefined;
  /** Said of a nonpayable function, by `Fn.rules` and `Contract.rules`: it is then read. */
  readonly sideEffects?: false | undefined;
  /**
   * `false`: its memory asks no store and writes none, whatever the program says. `Fn.firstOf`'s:
   * its key is its first function's, and its answer can be another's.
   */
  readonly store?: false | undefined;
  /**
   * The rule its answers are kept by, from the rule a read has, at a block hash `"Infinity"`:
   * that rule, when it does not say. `Fn.optional`'s keeps a `None` by no duration, as an
   * address with no code yet answers nothing too.
   */
  readonly kept?: ((timeToLive: TimeToLive | undefined) => TimeToLive | undefined) | undefined;
  /** The errors of the function `cache` was written on: a revert its rule is given is theirs. */
  readonly errors?: ReadonlyArray<Err.Any>;
}

/**
 * What a function is made of. `F` is what its types of your own fail with: `Fn.Fn` says it of
 * the definition it holds.
 */
export interface Definition<out F = unknown> {
  /** What a node knows it by. A constructor has none a node knows: its bytecode is in its place. */
  readonly known: Pick<Signature, "text" | "selector">;
  /** The types of its arguments, in order. */
  readonly inputs: ReadonlyArray<Type<any, F>>;
  readonly outputs: Outputs<F>;
  /** The custom errors a call of it can revert with. */
  readonly errors: ReadonlyArray<Err.Any>;
  /** What it says of its reads. */
  readonly rules: Rules;
  /** How a read of it asks the node, when not with its request as it is. */
  readonly ask?: Ask | undefined;
}

/** A function that returns nothing: what a node answers is not read. */
export const nothing: Outputs = {
  types: [],
  result: () => undefined,
  values: () => [],
  refused: undefined,
};

/** One returned value, a struct included. */
export const one = (type: Type<any, any>): Outputs => ({
  types: [type],
  result: ([value]) => value,
  values: (value) => [value],
  refused: undefined,
});

/** Returned values by their place, a single one too. None in an empty list. */
export const listed = (types: ReadonlyArray<Type<any, any>>): Outputs =>
  types.length === 0
    ? nothing
    : {
        types,
        result: (values) => values,
        values: (result) => (Array.isArray(result) ? result : []),
        refused: undefined,
      };

/** Several returned values, by name. */
export const several = (outputs: Written): Outputs => {
  const { names, types, refused } = fieldsOf(outputs);
  return {
    types,
    names,
    result: (values) => named(names, values),
    values: (result) => valuesOf(names, result),
    refused,
  };
};

const functions = new WeakMap<object, Fn.Any>();

/**
 * The function a failure is of. A read of `Fn.firstOf` fails as one of its functions does, which
 * is not the one called. None for the error of a type of your own, an `AbiError` too.
 */
export const functionOf = (failure: object): Fn.Any | undefined => functions.get(failure);

/** Says of which function a failure is. The first one said is kept. */
export const failedIn = <E extends object>(fn: Fn.Any, failure: E): E => {
  if (!functions.has(failure)) functions.set(failure, fn);
  return failure;
};

/** An `AbiError` of a function says which one. The error of a type of your own is as it is. */
const of = <A>(fn: Fn.Any, result: Result.Result<A, Failed>): Result.Result<A, Failed> =>
  Result.mapError(result, (failure) =>
    failure instanceof AbiError
      ? failedIn(fn, new AbiError({ message: `${fn.name}: ${failure.message}` }))
      : failure,
  );

/** What is said of a function that returned no bytes where it returns something. */
export const noData = (fn: Fn.Any, cause: string): AbiError =>
  failedIn(fn, new AbiError({ message: `${fn.name}: it returned no data: ${cause}` }));

/** The calldata of a call: the selector, then the arguments. */
export const encodeInput = (
  fn: Fn.Any,
  args: ReadonlyArray<unknown>,
): Result.Result<Hex.Hex, Failed> =>
  of(
    fn,
    Result.map(
      encodeParameters(fn[TypeId].inputs, args),
      (bytes) => `${fn.selector}${Hex.fromBytes(bytes).slice(2)}` as Hex.Hex,
    ),
  );

/** The calldata of the data of a function, with the bytes said to follow it. */
export const encodeData = ({
  fn,
  args,
  suffix,
}: Fn.Data<any, any, any, any>): Result.Result<Hex.Hex, Failed> => {
  const bytes = encodeInput(fn, args);
  return suffix === undefined
    ? bytes
    : Result.map(bytes, (bytes) => `${bytes}${suffix.slice(2)}` as Hex.Hex);
};

/** The arguments of a call, from its calldata, which starts with the function's selector. */
export const decodeInput = (
  fn: Fn.Any,
  data: Uint8Array,
): Result.Result<ReadonlyArray<unknown>, Failed> =>
  of(fn, decodeParameters(fn[TypeId].inputs, data.subarray(4)));

/**
 * What a function returned, from the bytes a node answered. `to` is the
 * address called, when it is known: it is named where nothing came back.
 */
export const decodeOutput = (
  fn: Fn.Any,
  data: Hex.Hex,
  to?: Address.Address,
): Result.Result<unknown, Failed> => {
  const { types, result, refused, decode } = fn[TypeId].outputs;
  if (refused !== undefined) return of(fn, Result.fail(refused));
  if (decode !== undefined) return decode(data, to);
  if (types.length === 0) return Result.succeed(undefined);
  if (data === "0x") {
    const where = to ?? "the address called";
    const cause = `there may be no contract at ${where}, or the one there does not return what the ABI says`;
    return Result.fail(noData(fn, cause));
  }
  return of(
    fn,
    Result.flatMap(bytesOf(data), (bytes) => Result.map(decodeParameters(types, bytes), result)),
  );
};

/** The bytes a node answers for a call of a function that returned `result`. */
export const encodeOutput = (fn: Fn.Any, result: unknown): Result.Result<Hex.Hex, Failed> => {
  const { types, names = [], values, refused, encode } = fn[TypeId].outputs;
  if (refused !== undefined) return of(fn, Result.fail(refused));
  if (encode !== undefined) return encode(result);
  const given = values(result);
  return of(
    fn,
    Result.mapBoth(encodeParameters(types, given), {
      onSuccess: Hex.fromBytes,
      onFailure: (failure) => {
        const [name, why] = refusalOf({ names, types }, given, failure);
        // the error of a type of your own is the caller's, as it is
        return name !== undefined && why instanceof AbiError
          ? new AbiError({ message: `${name}: ${why.message}` })
          : why;
      },
    }),
  );
};
