/**
 * Which methods only read. A read may leave before the chain of its node is known, and may be
 * sent again when its answer was lost. Any other may send, sign or ask a person something, and
 * so may one nobody listed here: it is sent once, to a node that is known.
 *
 * ```text
 * eth_get…                 a read, unless `send` or `sign` is in its name. Two others are none:
 *                          `getFilterChanges` empties a filter, and a wallet asks its user
 *                          before `getEncryptionPublicKey`
 * the names listed here    a read
 * any other name           no read, whatever its namespace is
 * ```
 */

/** The names of each namespace that read, as the clients document them. */
const listed: Readonly<Record<string, string>> = {
  eth:
    "accounts|baseFee|blobBaseFee|blockNumber|call|capabilities|chainId|coinbase|config|" +
    "createAccessList|estimateGas|feeHistory|gasPrice|getTransactionBySenderAndNonce|" +
    "maxPriorityFeePerGas|pendingTransactions|protocolVersion|simulateV1|syncing",
  net: "listening|peerCount|version",
  web3: "clientVersion|sha3",
  txpool: "content|contentFrom|inspect|status",
  trace:
    "block|call|callMany|filter|get|rawTransaction|replayBlockTransactions|replayTransaction|" +
    "transaction",
  debug:
    "getBadBlocks|getRawBlock|getRawBlockAccessList|getRawHeader|getRawReceipts|" +
    "getRawTransactions?|storageRangeAt|traceBlock|traceBlockByHash|traceBlockByNumber|traceCall|" +
    "traceCallMany|traceTransaction",
  pimlico: "getUserOperationGasPrice|getUserOperationStatus",
  rundler: "getUserOperationGasPrice",
};

const reads = new RegExp(
  `^(?:${Object.entries(listed)
    .map(([namespace, names]) => `${namespace}_(?:${names})`)
    .join("|")}|eth_get(?!FilterChanges$|EncryptionPublicKey$|.*[sS](?:end|ign)).*)$`,
);

/** Whether a method only reads. */
export const isRead = (method: string): boolean => reads.test(method);

/**
 * The methods that change what the node holds for the program, and nothing else: a filter, a
 * subscription, or the logs a filter gives once. One the node refused without running it may be
 * sent again. One whose answer was lost may not: its logs would be lost with it.
 */
const held: ReadonlySet<string> = new Set([
  "eth_subscribe",
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_uninstallFilter",
  "eth_getFilterChanges",
]);

/** Whether a method only changes what the node holds for the program. */
export const isHeld = (method: string): boolean => held.has(method);

/**
 * Whether a method hands over something signed, which is paid for once it is taken: a transaction, or
 * an operation of an account (ERC-4337). It is the same one wherever it goes.
 */
export const isSigned = (method: string): boolean =>
  method === "eth_sendRawTransaction" ||
  method === "eth_sendRawTransactionSync" ||
  method === "eth_sendUserOperation";

/**
 * Whether two nodes may be given the same request: a read, a filter, and what is signed. What a node
 * or a wallet signs itself would be another transaction.
 */
export const isForAny = (method: string): boolean =>
  isRead(method) || isHeld(method) || isSigned(method);

/**
 * What a wallet is asked whatever its chain: which one it is on, to move to another, who its
 * accounts are, to push no more. A `wallet_` method that is for a chain names it.
 */
export const isOfNoChain = (method: string): boolean =>
  method.startsWith("wallet_") ||
  method === "eth_chainId" ||
  method === "eth_accounts" ||
  method === "eth_requestAccounts" ||
  method === "eth_unsubscribe";
