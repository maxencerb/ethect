import type { Error } from "../../transport/service.ts";

/** What a node answers with for a method it does not have. */
const reasons = new Set(["MethodNotFound", "MethodNotSupported", "UnsupportedMethod"]);

/** Whether a failure is a node saying it has no such method, and nothing else. */
export const unserved = (error: Error): boolean =>
  error._tag === "RpcError" && reasons.has(error.reason._tag);
