import { Schema } from "effect";
import { Address } from "@ethect/core";

/** Who is signed in, and what the server keeps for them. What each route of a session answers. */
export const Session = Schema.NullOr(
  Schema.Struct({ address: Address.schema, following: Schema.Array(Address.schema) }),
);
export type Session = typeof Session.Type;
