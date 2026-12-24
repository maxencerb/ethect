/**
 * What a client and a relay both count on: Reown's relay has these, and the one of this package.
 */

/**
 * The longest message, in characters: a request (tag 1108), then any other kind, an answer
 * included.
 */
export const LONGEST = 399_000;
export const LONGEST_OTHER = 106_496;
/** The most topics of one request. */
export const BATCH = 500;
/**
 * The code a relay closes a socket with when it does not want this client: another try ends the
 * same.
 */
export const UNWANTED = 3000;
