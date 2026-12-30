import { RpcError } from "../errors/RpcError.ts";
import { TransportError } from "../errors/TransportError.ts";
import type { Error } from "../transport/service.ts";
import { unended } from "./quoted.ts";

/** The same failure, that says what it means here. `say` is given its words, with no full stop. */
export const reworded = (error: Error, say: (said: string) => string): Error => {
  const message = say(unended(error.message));
  if (error._tag === "TransportError") {
    return new TransportError({ reason: error.reason, message, cause: error });
  }
  const { code, data, reason } = error;
  return new RpcError({ code, reason, ...(data !== undefined && { data }), message });
};
