/**
 * A value that does not match its method's schema: params that cannot be
 * encoded (nothing was sent), or a result the node sent in an unexpected shape.
 *
 * `value` is that value as it was: the params as given, or the result as it
 * was received, without the URL and the secret headers of a transport where it
 * repeats them. It stays out of the message, which it could make large.
 */
import { Data } from "effect";

/**
 * A schema failure on the `params` or the `result` of `method`.
 *
 * It is no Schema: `Err.schema(CodecError)` is its Schema, which writes `value` as JSON, and
 * `cause` as an error with the name and the message of the `Schema.SchemaError`. `new` checks
 * nothing, and never throws.
 */
export class CodecError extends Data.TaggedError("CodecError")<{
  readonly method: string;
  readonly on: "params" | "result";
  /** The params or the result that failed, as they were, and without what is secret to a transport. */
  readonly value: unknown;
  /**
   * Why the value does not match: a `Schema.SchemaError` where it was made. Read back from
   * JSON, an `Error` with the same name and message, and no `issue`.
   */
  readonly cause: Error;
}> {
  override get message(): string {
    return `Invalid ${this.on} for ${this.method}: ${this.cause.message}`;
  }
}
