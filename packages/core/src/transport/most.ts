/** How much of what a node sends is read, and kept. */
import { TransportError } from "../errors/TransportError.ts";

/**
 * How many bytes of an answer are read: what `maxAnswerBytes` says, and 256 MiB when it says nothing.
 * Reth sends 160 MiB at most, and the gateways that say a limit no more: it is for a trace of a whole
 * block. A text has 512 MiB at most in V8.
 *
 * `NaN` says nothing: it is what `Number` makes of a setting that is missing.
 */
export const mostOf = (given = Number.NaN): number => (Number.isNaN(given) ? 2 ** 28 : given);

/** The failure of an answer that is longer than what is read. */
export const tooLong = (name: string, most: number): TransportError =>
  new TransportError({
    reason: { _tag: "MalformedResponse", body: undefined },
    message: `${name} answered with more than ${most} bytes, the most that is read: maxAnswerBytes says how many`,
  });
