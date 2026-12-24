/**
 * Which methods only read. A read may leave before the chain of its node is known, and may be
 * sent again when its answer was lost. Any other may send, sign or ask a person something, and
 * so may one nobody listed here: it is sent once, to a node that is known.
 */

/**
 * The `eth_` methods that read. Two that start as a read does are none: one empties a filter,
 * and a wallet asks its user before the other.
 */
const reading =
  "accounts|baseFee|blobBaseFee|blockNumber|call|capabilities|chainId|coinbase|config|" +
  "createAccessList|estimateGas|feeHistory|gasPrice|get(?!FilterChanges|EncryptionPublicKey).*|" +
  "maxPriorityFeePerGas|pendingTransactions|protocolVersion|simulateV1|syncing";

const reads = new RegExp(
  `^(?:eth_(?:${reading})|(?:net|web3|trace|txpool)_.*|debug_(?:trace|getRaw).*)$`,
);

/** Whether a method only reads. */
export const isRead = (method: string): boolean => reads.test(method);

/**
 * The methods that change what the node holds for the program, and nothing else: a filter, a
 * subscription, or the logs a filter gives once. One the node refused without running it may be
 * sent again. One whose answer was lost may not: its logs would be lost with it.
 */
export const isHeld = (method: string): boolean =>
  method === "eth_subscribe" || method === "eth_getFilterChanges" || method.endsWith("Filter");
