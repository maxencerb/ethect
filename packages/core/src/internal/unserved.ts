import type { CodecError } from "../errors/CodecError.ts";
import type { Error } from "../transport/service.ts";

/**
 * What a node, or a wallet in front of one, answers with for a method it does not have: -32601,
 * -32004 or 4200.
 */
const reasons = new Set(["MethodNotFound", "MethodNotSupported", "UnsupportedMethod"]);

/** Whether a failure is a node or a wallet saying it has no such method, and nothing else. */
export const unserved = (error: Error | CodecError): boolean =>
  error._tag === "RpcError" && reasons.has(error.reason._tag);

/**
 * Whether a node refused an `eth_call` for the overrides it carries. One that takes fewer params
 * says the params are invalid, as Rootstock and Scroll do.
 */
export const refused = (error: Error | CodecError): boolean =>
  unserved(error) || (error._tag === "RpcError" && error.reason._tag === "InvalidParams");
