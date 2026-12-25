import type * as Address from "../primitives/Address.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";

/**
 * The logs of some contracts, each once and in their order. A wallet can give the receipt of its
 * one transaction for each call that was in it: the same log twice is one deposit, or one
 * withdrawal.
 */
export const logsOf = (
  logs: Receipt.Receipt["logs"],
  ...contracts: ReadonlyArray<Address.Address>
): Receipt.Receipt["logs"] => {
  const known = new Set<string>();
  return logs.filter(({ address, blockHash, logIndex }) => {
    const place = `${blockHash}:${logIndex}`;
    if (!contracts.includes(address) || known.has(place)) return false;
    known.add(place);
    return true;
  });
};
