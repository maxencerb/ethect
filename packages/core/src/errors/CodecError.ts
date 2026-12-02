/**
 * A value that does not match its method's schema: params that cannot be
 * encoded (nothing was sent), or a result the node sent in an unexpected shape.
 *
 * `value` is that value as it was: the params as given, or the result as it
 * was received. It stays out of the message, which it could make large.
 */
import { Schema } from "effect";
import { AnyJson } from "../internal/untyped.ts";

/**
 * A schema failure on the `params` or the `result` of `method`.
 *
 * The class is its Schema. `value` is written as JSON, and `cause` as an error with the name
 * and the message of the `Schema.SchemaError`.
 */
export class CodecError extends Schema.TaggedError<CodecError>()("CodecError", {
  method: Schema.String,
  on: Schema.Literals(["params", "result"]),
  value: AnyJson,
  cause: Schema.Defect(),
}) {
  /**
   * Why the value does not match: a `Schema.SchemaError` where it was made. Read back from
   * JSON, an `Error` with the same name and message, and no `issue`.
   */
  declare readonly cause: Error;

  /** Checks nothing: with fields of their types, `new` never throws. */
  constructor(
    fields: {
      readonly method: string;
      readonly on: "params" | "result";
      /** The params or the result that failed, as they were. */
      readonly value: unknown;
      readonly cause: Error;
    },
    options?: Schema.MakeOptions,
  ) {
    super(fields, { ...options, disableChecks: true });
  }

  override get message(): string {
    return `Invalid ${this.on} for ${this.method}: ${this.cause.message}`;
  }
}
