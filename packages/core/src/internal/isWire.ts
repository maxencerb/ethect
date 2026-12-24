/** Whether a value is an error object, as a node answers one and a provider rejects with one. */
import { Schema } from "effect";
import { Wire } from "../errors/RpcError.ts";

export const isWire = Schema.is(Wire);
