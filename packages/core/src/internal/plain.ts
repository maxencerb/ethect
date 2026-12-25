/**
 * What a check or a getter of this library says of itself to the decoder of
 * `decoder.ts`: the same test, the same reading, as a plain function that
 * builds no issue and makes no Effect. Schema reads none of it: it runs the
 * check or the getter this sits on, which stays the definition. The two are
 * written from one function wherever that can be, and
 * `test/internal/decoder.test.ts` holds them to the same answers.
 *
 * ```text
 * a check    its annotations hold the test: `tested`
 *            and the test of an answer that is trusted, where it has one: `trusting`
 * a getter   its function holds the reading, as its `plain`: `reads`
 *            and that of an optional key, which values say nothing: `dropping`
 * ```
 */
import type { Schema, SchemaAST } from "effect";
import type { Check } from "../primitives/Hex.ts";

// The key, in the annotations of a check, of the test it runs.
const key = "ethect/test";

/**
 * The annotations of a check that says the test it runs is `test`: those
 * given, and the test. Built by a call, which the build marks pure: a key
 * computed inside a literal would have a bundler keep the schema it is in.
 */
export const tested = <Value>(
  test: (value: Value) => boolean,
  annotations?: Schema.Annotations.Filter,
): Schema.Annotations.Filter => ({ ...annotations, [key]: test });

// The key of the test it runs on an answer that is trusted.
const trusted = "ethect/shape";

/**
 * `annotations`, for a check that says what it tests of an answer that is
 * trusted: `shape`, the form of the value and no more. A check that says
 * none runs its test on every answer.
 */
export const trusting = <Value>(
  shape: (value: Value) => boolean,
  annotations: Schema.Annotations.Filter,
): Schema.Annotations.Filter => ({ ...annotations, [trusted]: shape });

/**
 * The test a check says it runs where answers are checked as `as` says, or
 * `undefined` for one that says nothing: its filter runs then, whatever `as` is.
 */
export const testOf = (
  check: SchemaAST.Filter<any>,
  as: Check,
): ((value: unknown) => boolean) | undefined => {
  const annotations = check.annotations;
  const test = as === "shape" ? (annotations?.[trusted] ?? annotations?.[key]) : annotations?.[key];
  return test as ((value: unknown) => boolean) | undefined;
};

/**
 * `getter`, the function of a getter that answers an Effect, which now says
 * how the same is read with none: `plain` answers the value, or `undefined`
 * for what the getter fails on.
 */
export const reads = <Getter extends (...args: ReadonlyArray<any>) => unknown>(
  getter: Getter,
  plain: (value: any) => unknown,
): Getter => Object.assign(getter, { plain });

/**
 * `transform`, the function of a getter of a key that may be absent, which now says what it does:
 * a value `empty` holds for is an absent key, and any other is passed on as it is. An absent key
 * is given `instead`, where there is one, and stays absent otherwise.
 */
export const dropping = <Transform extends (option: any) => unknown>(
  transform: Transform,
  empty: (value: unknown) => boolean,
  instead?: () => unknown,
): Transform => Object.assign(transform, { drops: { empty, instead } });

/** Which values a getter's function says it drops, or `undefined` for one that says nothing. */
export const dropsOf = (
  getter: unknown,
):
  | { readonly empty: (value: unknown) => boolean; readonly instead: (() => unknown) | undefined }
  | undefined => (getter as { readonly drops?: ReturnType<typeof dropsOf> }).drops;

/** The reading a getter's function says it does, or `undefined` for one that says nothing. */
export const readingOf = (getter: unknown): ((value: unknown) => unknown) | undefined =>
  (getter as { readonly plain?: (value: unknown) => unknown }).plain;
