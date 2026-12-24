import type * as Chain from "../chain/Chain.ts";
import { TransportError } from "../errors/TransportError.ts";
import type { Error } from "./service.ts";
import { TransportUnknownChain } from "./unknownChain.ts";

/** The failures of transports that are on another chain than the one they were given for. */
const mismatches = new WeakSet<Error>();

/**
 * Whether a failure says that a transport is on another chain. That is a mistake in what the
 * program was given, and no failure of a node: a request never moves on from it, and is never
 * sent again.
 */
export const isMismatch = (error: Error): boolean => mismatches.has(error);

/**
 * A request has one failure type, a transport's: the mismatch is a `TransportError` whose
 * `cause` is the `TransportUnknownChain`.
 */
export const mismatch = (chain: Chain.Any, name: string, actual: number): TransportError => {
  const message = `The transport ${name} given for chain ${chain.id} is on chain ${actual}`;
  const error = new TransportError({
    reason: { _tag: "Unreachable" },
    message,
    cause: new TransportUnknownChain({ chainId: chain.id, message }),
  });
  mismatches.add(error);
  return error;
};
