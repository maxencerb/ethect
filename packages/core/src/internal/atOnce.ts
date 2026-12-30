/**
 * How many transactions of one pending are asked about at the same time. More than a program sends
 * together, so that a wait of a few hundred is as fast as the node: this is for a pending that is read
 * from storage, whose text can name any number of them. The others are asked about as the first ones
 * are answered, and none is left out: a pending that is not read whole would be paid again.
 */
export const AT_ONCE = { concurrency: 256 } as const;
