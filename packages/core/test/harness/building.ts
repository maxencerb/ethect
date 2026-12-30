/** A node that gives the receipts of the block it still builds, as those of the OP Stack do. */
import { Effect } from "effect";
import { Transport } from "../../src/index.ts";
import { chainOf, register } from "../../src/internal/chain.ts";

/**
 * Until `sealed`, a receipt has the number of its block, and a hash that is of no block: the chain
 * does not have that block. Nothing in the receipt says so.
 */
export const building = () => {
  const node = { sealed: false };
  const provide = Effect.updateService(Transport.Transport, (real) => {
    const early = Transport.Transport.of({
      ...real,
      request: (method, params) => {
        const answer = real.request(method, params);
        if (node.sealed) return answer;
        if (
          method === "eth_getBlockByNumber" &&
          String((params as ReadonlyArray<unknown>)[0]).startsWith("0x")
        )
          return Effect.succeed(null);
        if (method !== "eth_getTransactionReceipt") return answer;
        const blockHash = `0x${"ee".repeat(32)}`;
        return Effect.map(answer, (receipt) => receipt && { ...(receipt as object), blockHash });
      },
    });
    const chain = chainOf(real);
    if (chain !== undefined) register(early, chain);
    return early;
  });
  return Object.assign(node, { provide });
};
