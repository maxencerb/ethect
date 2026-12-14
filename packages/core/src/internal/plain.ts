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
 * a getter   its function holds the reading, as its `plain`: `reads`
 * ```
 */
import type { Schema, SchemaAST } from "effect";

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

/** The test a check says it runs, or `undefined` for one that says nothing. */
export const testOf = (check: SchemaAST.Filter<any>): ((value: unknown) => boolean) | undefined =>
  check.annotations?.[key] as ((value: unknown) => boolean) | undefined;

/**
 * `getter`, the function of a getter that answers an Effect, which now says
 * how the same is read with none: `plain` answers the value, or `undefined`
 * for what the getter fails on.
 */
export const reads = <Getter extends (...args: ReadonlyArray<any>) => unknown>(
  getter: Getter,
  plain: (value: any) => unknown,
): Getter => Object.assign(getter, { plain });

/** The reading a getter's function says it does, or `undefined` for one that says nothing. */
export const readingOf = (getter: unknown): ((value: unknown) => unknown) | undefined =>
  (getter as { readonly plain?: (value: unknown) => unknown }).plain;
