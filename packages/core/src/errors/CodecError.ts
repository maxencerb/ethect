/**
 * A value that does not match its method's schema: params that cannot be
 * encoded (nothing was sent), or a result the node sent in an unexpected shape.
 *
 * `value` is that value as it was: the params as given, or the result as it
 * was received. It stays out of the message, which it could make large.
 */
import { Data, type Schema } from "effect";

/** A schema failure on the `params` or the `result` of `method`. */
export class CodecError extends Data.TaggedError("CodecError")<{
  readonly method: string;
  readonly on: "params" | "result";
  /** The params or the result that failed, as they were. */
  readonly value: unknown;
  readonly cause: Schema.SchemaError;
}> {
  override get message(): string {
    return `Invalid ${this.on} for ${this.method}: ${this.cause.message}`;
  }
}
