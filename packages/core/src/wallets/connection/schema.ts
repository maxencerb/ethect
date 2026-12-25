/** The state of a connection as JSON data: what `Connection.State` reads and writes. */
import { Schema } from "effect";
import { Count } from "../../internal/json.ts";
import { optional } from "../../internal/schema.ts";
import * as Address from "../../primitives/Address.ts";

const Disconnected = Schema.Struct({
  _tag: Schema.Literal("Disconnected"),
  left: optional(Schema.String),
  asked: optional(Schema.String),
});

const Reconnecting = Schema.Struct({
  _tag: Schema.Literal("Reconnecting"),
  wallet: Schema.String,
  accounts: Schema.Array(Address.wireSchema),
  chainId: Count,
  host: optional(Schema.Literal(true)),
  asked: optional(Schema.String),
});

const Connected = Schema.Struct({
  _tag: Schema.Literal("Connected"),
  wallet: Schema.String,
  accounts: Schema.NonEmptyArray(Address.wireSchema),
  chainId: Count,
  host: optional(Schema.Literal(true)),
});

const Connecting = Schema.Struct({
  _tag: Schema.Literal("Connecting"),
  wallet: Schema.String,
  left: optional(Schema.String),
  replaces: optional(Schema.Union([Connected, Reconnecting])),
});

export const states = Schema.Union([Disconnected, Connecting, Reconnecting, Connected]);
