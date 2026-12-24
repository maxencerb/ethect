/**
 * The Schemas of the errors of a request: `RpcError`, `TransportError` and `CodecError`. Each
 * is built the first time it is asked for, then kept. Written, an error is its tag and its
 * fields; read back, it is an instance of its class.
 */
import { Option, Schema, SchemaTransformation } from "effect";
import { ofClass, once } from "../internal/errorSchema.ts";
import { codes } from "../internal/rpcCodes.ts";
import { AnyJson, Local, OptionalJson } from "../internal/untyped.ts";
import * as Hex from "../primitives/Hex.ts";
import { CodecError } from "./CodecError.ts";
import type * as Rpc from "./RpcError.ts";
import { RpcError } from "./RpcError.ts";
import type * as Transport from "./TransportError.ts";
import { TransportError } from "./TransportError.ts";

/** The Schema of the reasons of an error that carry nothing: one struct for all of their tags. */
export const bare = <Tag extends string>(tags: ReadonlyArray<Tag>) =>
  Schema.Struct({ _tag: Schema.Literals(tags) });

/** The reason of an `RpcError`: revert data the node did not send is an absent key. */
const rpcReason = (): Schema.Codec<Rpc.Reason, Rpc.Encoded["reason"]> =>
  Schema.Union([
    Schema.TaggedStruct("ExecutionReverted", {
      data: Schema.optionalKey(Schema.toEncoded(Hex.schema)).pipe(
        Schema.decodeTo(
          Schema.UndefinedOr(Hex.schema),
          SchemaTransformation.transformOptional<string | undefined, string>({
            decode: (data) => Option.some(Option.getOrUndefined(data)),
            encode: Option.flatMap(Option.fromUndefinedOr),
          }),
        ),
      ),
    }),
    // Its type is one object with a union of tags, not the union of one object per tag that
    // `Reason` is: hence the cast.
    bare([...(Object.keys(codes) as Array<keyof typeof codes>), "RateLimited", "Unknown"]),
  ]) as never;

/** The wait a server asks for, in milliseconds. */
const retryAfter = Schema.optionalKey(Schema.DurationFromMillis);

export const rpcError = once<typeof RpcError>(() =>
  ofClass(RpcError, "RpcError", {
    code: Schema.Number,
    message: Schema.String,
    data: OptionalJson,
    reason: rpcReason(),
    http: Schema.optionalKey(Schema.Struct({ status: Schema.Number, retryAfter })),
  }),
);

/** The reason of a `TransportError`: the body of a malformed answer as JSON. */
const transportReason = (): Schema.Codec<Transport.Reason, unknown> =>
  Schema.Union([
    Schema.TaggedStruct("Unreachable", { unsent: Schema.optionalKey(Schema.Literal(true)) }),
    Schema.TaggedStruct("HttpStatus", { status: Schema.Number, body: Schema.String, retryAfter }),
    Schema.TaggedStruct("ConnectionLost", {}),
    Schema.TaggedStruct("Timeout", {}),
    Schema.TaggedStruct("WrongChain", { expected: Schema.Number, actual: Schema.Number }),
    Schema.TaggedStruct("Closed", {}),
    Schema.TaggedStruct("MalformedResponse", { body: AnyJson }),
    Schema.TaggedStruct("Unserializable", {}),
  ]);

export const transportError = once<typeof TransportError>(() =>
  ofClass(TransportError, "TransportError", {
    reason: transportReason(),
    message: Schema.String,
    cause: Local,
  }),
);

export const codecError = once<typeof CodecError>(() =>
  ofClass(CodecError, "CodecError", {
    method: Schema.String,
    on: Schema.Literals(["params", "result"]),
    value: AnyJson,
    cause: Schema.Defect(),
  }),
);
