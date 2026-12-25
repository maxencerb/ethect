/**
 * When a sign is enough. One head at which something looks wrong says little: a node is a block
 * behind another one, or has a block and not its receipts yet. Heads alone say little too: on a
 * chain of four blocks a second, three of them are less than a second. So a sign counts once it
 * was seen so many times in a row, and for so long.
 */

/**
 * Something seen at every look since the first one: how many times, and since when, in
 * milliseconds.
 */
export interface Sign {
  readonly times: number;
  readonly since: number;
}

/** How many times in a row, and for how many milliseconds, before a sign is acted on. */
interface Enough {
  readonly times: number;
  readonly lasting: number;
}

/**
 * The node knows nothing of a hash. A wallet sends through a node of its own, and this one may
 * hear of it later.
 */
export const FORGOTTEN: Enough = { times: 3, lasting: 120_000 };

/** The nonce of a transaction is taken, and it has no receipt. */
export const TAKEN: Enough = { times: 2, lasting: 10_000 };

/**
 * What would settle a transaction could not be read: the receipt of one that is in a block, the
 * block that took its nonce, the block of its receipt.
 */
export const UNREAD: Enough = { times: 3, lasting: 60_000 };

/**
 * A signer could not say where a handle stands. A service that is restarted is away for that long.
 */
export const UNSAID: Enough = { times: 3, lasting: 60_000 };

/** A signer says that a handle is in a block, and names no transaction that is in one. */
export const UNNAMED: Enough = { times: 3, lasting: 10_000 };

/**
 * A signer says that something took the place of a handle's calls. Longer than a slot of Ethereum:
 * a block that the next one replaces is gone by then.
 */
export const REPLACED: Enough = { times: 2, lasting: 15_000 };

/**
 * What took their place is in the last block: the one that a reorganization takes out most often. A
 * chain that goes on has another one on top of it long before that.
 */
export const TOPMOST: Enough = { times: 2, lasting: 60_000 };

/**
 * How many blocks deep something that took the place of calls is, before a signer that looked for
 * itself says so: a reorganization may undo it.
 */
export const SETTLED = 10n;

/** As long before the head as this, in seconds, for one look to be enough. */
export const LONG = 120n;

/** How far from now the last block of a chain may be, in milliseconds. */
const FRESH = 60_000;

/** A block: how high it is, and when it was made, in seconds. */
export interface Made {
  readonly number: bigint;
  readonly timestamp: bigint;
}

/**
 * Whether a head is of this minute, on the clock of the machine. A node that stopped, or that stayed on
 * a fork the chain left, has an older one: what is deep there may be nowhere on the chain.
 */
export const isFresh = (head: Made, now: number): boolean =>
  Math.abs(now - Number(head.timestamp) * 1000) < FRESH;

/** Whether a block is so long before the head that no reorganization is likely to undo it. */
export const isLongBefore = (block: Made, head: Made): boolean =>
  head.number - block.number >= SETTLED && head.timestamp - block.timestamp >= LONG;

/** A sign that is seen once more, or for the first time. */
export const seen = (sign: Sign | undefined, now: number): Sign =>
  sign === undefined ? { times: 1, since: now } : { ...sign, times: sign.times + 1 };

/** Whether a sign was seen often enough, for long enough. */
export const isSure = (sign: Sign, now: number, { times, lasting }: Enough): boolean =>
  sign.times >= times && now - sign.since >= lasting;
