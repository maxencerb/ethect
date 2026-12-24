/** Monad and its test network. */
const chains: ReadonlySet<number | undefined> = new Set([143, 10143]);

/**
 * Whether a chain charges for the gas limit of a transaction, and not for the gas it used. Its
 * receipts then say the limit as `gasUsed`, whether the transaction ran out of gas or not.
 */
export const chargesLimit = (chainId: number | undefined): boolean => chains.has(chainId);
