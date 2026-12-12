/**
 * A type of your own, as a type `Abi` gives: plain functions to and from its values. No
 * Schema, and no Effect: a codec is synchronous, so that a program that only encodes ships
 * neither Schema nor the code that runs effects inside it.
 */
import { Result } from "effect";
import { codecOf, Failure, isStop, make, type Type } from "../Type.ts";

/**
 * A type of your own, stored as `type` is, for a conversion that cannot fail: `decode` makes
 * your value of what `type` decodes to, `encode` gives back what `type` encodes.
 *
 * ```ts
 * const Usdc = Abi.uint256.pipe(
 *   Abi.map({
 *     decode: (raw: bigint) => BigDecimal.make(raw, 6),
 *     encode: (amount: BigDecimal.BigDecimal) => BigDecimal.scale(amount, 6).value,
 *   }),
 * );
 * ```
 *
 * A function that throws is a defect, as everywhere in Effect: the effect that encodes or
 * decodes dies with what it threw. A conversion that can refuse a value is `Abi.mapOrFail`.
 * It ships no Schema: a type made with a Schema transformation is `Abi.fromSchema`.
 */
export const map =
  <A, B>(transformation: { readonly decode: (value: A) => B; readonly encode: (value: B) => A }) =>
  <E>(type: Type<A, E>): Type<B, E> => {
    const inner = codecOf(type);
    const { decode, encode } = transformation;
    return make<B, E>({
      layout: inner.layout,
      toPlain: (value) => inner.toPlain(encode(value as B)),
      fromPlain: (plain) => {
        const value = inner.fromPlain(plain);
        return isStop(value) ? value : decode(value);
      },
      same: false,
      source: { kind: "map", from: type, decode, encode, fails: false },
    });
  };

/**
 * A type of your own, stored as `type` is, for a conversion that can refuse a value: each
 * function gives a `Result`. Encoding or decoding a value it refuses fails with the error it
 * gave, beside an `AbiError` and not inside one, and the type says it: `Abi.Type<B, E>`.
 * Every struct, tuple, array, function, event and error built on it says it too.
 *
 * ```ts
 * class OverHundred extends Data.TaggedError("OverHundred")<{ readonly percent: number }> {}
 *
 * const Percent = Abi.uint16.pipe(
 *   Abi.mapOrFail({
 *     decode: (bps: number) => Result.succeed(bps / 100),
 *     encode: (percent: number) =>
 *       percent > 100
 *         ? Result.fail(new OverHundred({ percent }))
 *         : Result.succeed(Math.round(percent * 100)),
 *   }),
 * );
 * // Abi.encode(Percent, 120): Effect<Hex, AbiError | OverHundred>
 * ```
 *
 * A function that throws is a defect, as with `Abi.map`. A conversion that needs an effect or
 * a service is a Schema transformation: `Abi.fromSchema` with `SchemaGetter.transformOrFail`.
 */
export const mapOrFail =
  <A, B, E1, E2>(transformation: {
    readonly decode: (value: A) => Result.Result<B, E1>;
    readonly encode: (value: B) => Result.Result<A, E2>;
  }) =>
  <E>(type: Type<A, E>): Type<B, E | E1 | E2> => {
    const inner = codecOf(type);
    const { decode, encode } = transformation;
    return make<B, E | E1 | E2>({
      layout: inner.layout,
      toPlain: (value) => {
        const encoded = encode(value as B);
        return Result.isSuccess(encoded)
          ? inner.toPlain(encoded.success)
          : new Failure(encoded.failure);
      },
      fromPlain: (plain) => {
        const value = inner.fromPlain(plain);
        if (isStop(value)) return value;
        const decoded = decode(value);
        return Result.isSuccess(decoded) ? decoded.success : new Failure(decoded.failure);
      },
      same: false,
      source: { kind: "map", from: type, decode, encode, fails: true },
    });
  };
