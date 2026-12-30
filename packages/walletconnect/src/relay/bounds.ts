/**
 * What a client and a relay both count on: Reown's relay has these, and the one of this package.
 */
import type { Outgoing } from "./service.ts";

/**
 * The longest message, in characters: a request (tag 1108), then any other kind, an answer
 * included.
 */
export const LONGEST = 399_000;
export const LONGEST_OTHER = 106_496;
/** The longest frame that is read, in characters: a message, and what is said of it. */
export const FRAME = 1_000_000;
/** The most topics of one request. */
export const BATCH = 500;
/**
 * The code a relay closes a socket with when it does not want this client: another try ends the
 * same.
 */
export const UNWANTED = 3000;

/** When a message is of no use any more, in milliseconds since 1970. */
export const endOf = ({ ttl, until }: Pick<Outgoing, "ttl" | "until">, now: number): number =>
  Math.min(until ?? Infinity, now + ttl * 1000);
