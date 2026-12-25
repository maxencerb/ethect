import type * as Chain from "../chain/Chain.ts";
import { TransportError } from "../errors/TransportError.ts";
import { called } from "./connector.ts";
import type { Error } from "./service.ts";

/**
 * Whether a failure says that a transport is on another chain. That is a mistake in what the
 * program was given, and no failure of a node: a request never moves on from it, and is never
 * sent again.
 */
export const isMismatch = (error: Error): boolean => error.reason._tag === "WrongChain";

/** The failure of a request over the transport `name`, given for `chain` and on another one. */
export const mismatch = (chain: Chain.Any, name: string, actual: number): TransportError =>
  new TransportError({
    reason: { _tag: "WrongChain", expected: chain.id, actual },
    message: `The transport ${name} given for ${called(chain)} is on chain ${actual}`,
  });
