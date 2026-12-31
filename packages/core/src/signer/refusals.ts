/**
 * What a node means when it refuses a transaction, and what a wallet means when it will not
 * ask its user. A few of them say it with a code. The others say it in words, and each has its
 * own: this is the one place where those of a refused transaction are read. Words that are not
 * here are not guessed: the error stays what it is.
 *
 * An error is not always a refusal. A gateway answers for a node that said nothing in time, and a
 * node may give up on a request it still runs. {@link isRefusal} and {@link isUnknown} say which.
 * {@link isUnasked} and {@link isUnknownMethod} say it of a question.
 */
import { Predicate } from "effect";
import type { Reason, RpcError } from "../errors/RpcError.ts";
import { REVERT } from "../internal/revertWord.ts";
import { codes } from "../internal/rpcCodes.ts";
import { unserved } from "../internal/unserved.ts";
import type * as Hex from "../primitives/Hex.ts";
import { isTransient, isUntaken } from "../transport/failures.ts";
import type { Error } from "../transport/service.ts";

/**
 * What a refusal says of the transaction.
 *
 * - `"alreadyKnown"`: the node has this very transaction. For a signer that knows its hash it
 *   is no refusal: the transaction is where it was sent.
 * - `"nonceTooLow"`: the account already used the nonce.
 * - `"replacementUnderpriced"`: another transaction waits at that nonce, and this one does not
 *   pay enough more to take its place.
 * - `"insufficientFunds"`: the account cannot pay the value and the gas.
 * - `"gasTooLow"`: the gas limit is below what the transaction costs before it runs.
 * - `"feeTooLow"`: the fee is below what the node takes.
 * - `"busy"`: something of the account is on its way that this one cannot wait beside. A node keeps
 *   one transaction for an account that delegates (EIP-7702), or is about to, and never one with
 *   blobs (EIP-4844) beside one without. It takes this one once the other is mined.
 * - `"nonceTooHigh"`: the transaction before this one is not there. A node holds one that waits
 *   for another, unless it carries blobs: it takes that one once the other has arrived.
 *
 * After the first two the nonce is used. After any other the transaction went nowhere, and its
 * nonce is free.
 */
export type Refusal =
  | "alreadyKnown"
  | "nonceTooLow"
  | "replacementUnderpriced"
  | "insufficientFunds"
  | "gasTooLow"
  | "feeTooLow"
  | "busy"
  | "nonceTooHigh";

/** What the codes of `eth_simulateV1` say: Besu, Geth and others use them for nothing else. */
const byCode: Partial<Record<Reason["_tag"], Refusal>> = {
  NonceTooLow: "nonceTooLow",
  InsufficientFunds: "insufficientFunds",
  IntrinsicGasTooLow: "gasTooLow",
  BaseFeeTooLow: "feeTooLow",
};

/**
 * What a client writes in the message of its error for each refusal, in lowercase. A client adds
 * to it: Geth and reth the numbers, Erigon the name of its import result in front, Nethermind a
 * detail after a comma. `test/fixtures/refusals` holds the answer of each client.
 */
export const texts: Readonly<Record<Refusal, ReadonlyArray<string>>> = {
  alreadyKnown: [
    "already known", // Geth, reth, Erigon, Nethermind, Frontier
    "alreadyknown", // Nethermind, before it took Geth's words
    "known transaction", // Besu
    "existing txn with same hash", // Erigon
    "transaction already imported", // anvil
    "message with nonce already exists", // Lotus
  ],
  nonceTooLow: [
    "nonce too low", // all but ethrex
    "nonce for account too low", // ethrex
    "oldnonce", // Nethermind, before
  ],
  replacementUnderpriced: [
    "replacement transaction underpriced", // all but Erigon, which says it of a blob transaction
    "could not replace existing tx", // Erigon
    "replacementnotallowed", // Nethermind, before
    "existing transaction had higher priority", // Monad
    "newer transaction had higher priority", // Monad
    "replace a pooled transaction with an underpriced transaction", // ethrex
    "replace by fee has too low gaspremium", // Lotus
  ],
  insufficientFunds: [
    "insufficient funds", // all but ethrex
    "insufficientfunds", // Nethermind, before
    "outoffunds", // reth, from its EVM
    "upfront gas cost exceeds account balance", // Besu
    "signer had insufficient balance", // Monad
    "not enough funds", // Lotus
    "does not have enough balance to cover the tx cost", // ethrex
    "cumulative pending-tx cost", // ethrex: with what the account has waiting
    "insufficient account funds", // ethrex, from its EVM
  ],
  gasTooLow: [
    "intrinsic gas too low", // Geth, reth, Nethermind, anvil, Frontier
    "insufficient gas for floor data gas cost", // Geth
    "intrinsicgas", // Erigon
    "intrinsic gas exceeds gas limit", // Besu
    "gas limit too low", // Monad
    "insufficient of intrinsic gas required", // Hedera
    "intrinsic gas cost above gas limit", // ethrex
  ],
  feeTooLow: [
    "transaction underpriced", // reth, Nethermind
    "transaction gas price below minimum", // Geth
    "max fee per gas less than block base fee", // reth, anvil
    "underpriced", // Erigon
    "fee too low", // Erigon
    "feetoolow", // Nethermind, before
    "feetoolowtocompete", // Nethermind, before
    "gas price below configured minimum gas price", // Besu
    "gas price below current base fee", // Besu
    "gas price less than block base fee", // Frontier
    "below configured minimum gas price", // Hedera
    "gas fee cap too low", // Lotus
    "gasfeecap doesn't meet base fee lower bound", // Lotus
    "wei below the configured minimum", // ethrex: the tip
  ],
  // anvil has none: it queues what the others refuse
  busy: [
    "in-flight transaction limit reached for delegated accounts", // Geth, reth
    "in-flight transaction limit reached for delegated account", // Erigon
    "gapped-nonce tx from delegated accounts", // Geth, reth
    "gapped-nonce transaction from delegated account", // Erigon
    "authority already reserved", // Geth, reth, Erigon
    "address already reserved", // Geth, reth: blobs beside a transaction without, or the reverse
    "conflicts with existing transaction", // reth: the same
    "delegation nonce gap", // Nethermind
    "delegation authority has pending transaction", // Nethermind
    "delegation authority has pending transactions", // Besu
    "notcurrentnoncefordelegation", // Nethermind, before
    "delegatorhaspendingtx", // Nethermind, before
    "pending transaction type conflict", // Nethermind: blobs beside a transaction without
    "pendingtxsofconflictingtype", // Nethermind, before
    "replace a pooled transaction with one of a different category", // ethrex: the same
  ],
  // anvil has none: it holds blobs past a gap
  nonceTooHigh: [
    "nonce too high", // Geth, reth, Nethermind: of blobs. Besu: of any that is too far ahead
    "nonce-gapped blob transaction", // Erigon
    "rejecting gapped-nonce tx", // ethrex: of any, while its pool is nearly full
  ],
};

/**
 * What a client writes, in lowercase, when it refuses a transaction for a reason that has no name
 * here, and its code does not say that it refuses: Frontier and Monad give all of them the code of
 * an internal error, and Lotus the code 1. Besu and Hedera have one for each, which others use
 * for a node that is busy.
 */
export const unnamed: ReadonlyArray<string> = [
  "exceeds block gas limit", // Frontier, Besu
  "exceeds transaction gas limit", // Frontier, Monad
  "invalid chain id", // Frontier, Monad
  "max priority fee per gas higher than max fee per gas", // Frontier
  "submit transaction to pool failed", // Frontier
  "transaction validation error", // Frontier
  "max priority fee too high", // Monad
  "init code size limit exceeded", // Monad
  "encoded length limit exceeded", // Monad
  "transaction pool is full", // Monad
  "exceeds max gas per sec limit", // Hedera
  "oversized data", // Hedera
  "requested resource not found. address", // Hedera: no such account
  "too many pending messages for actor", // Lotus
  "mpool message too large", // Lotus
  "message not valid for block inclusion", // Lotus
  "transaction gas limit cap exceeded", // Besu
  "sender account not authorized to send transactions", // Besu
  "invalid signature", // Besu
  "gas required exceeds allowance", // Geth: the account cannot pay the gas a call takes
  "unknown account", // Geth, which has no key of the account
  "cannot estimate gas", // ethers, in a wallet made with it
];

/**
 * What a client writes, in lowercase, when it takes no transaction with authorizations: its chain
 * does not have EIP-7702, or not yet. It is read for a request that carries some, and no other.
 */
export const withoutDelegation: ReadonlyArray<string> = [
  "transaction type not supported", // Geth, reth
  "authorization list not supported", // reth
  "eip7702 is not supported", // anvil, reth
  "eip-7702 fields received but is not supported", // anvil
  "transaction type delegate_code is invalid", // Besu
  "transaction type is not activated", // Erigon
  "invalidtxtype", // Nethermind
  "unsupported transaction type", // Monad, Hedera
];

/**
 * What a wallet writes, in lowercase, when it asks its user nothing because it is asking
 * something already. MetaMask's code for it is -32002, which it also gives for a node of its
 * own that is down, and for a token it cannot verify. Rabby and Ambire have codes that mean
 * something else: Rabby's, while a window of its own is open, is that of a user who refuses.
 */
export const pending: ReadonlyArray<string> = [
  "already pending for origin", // MetaMask
  "already processing", // Rabby
  "after current approval resolve", // Rabby
  "until the previous transaction is fully processed", // Ambire
  "already asking for a signature", // a Safe around the page, as `safe/app/provider.ts` says it
];

/**
 * What Rabby 0.94.21 answers every request with while it holds no account, in lowercase. Its code
 * is that of a user who refuses, and no window was opened.
 */
export const accountless: ReadonlyArray<string> = ["must has at least one account"];

/**
 * What a wallet writes, in lowercase, when what it is asked to sign names another chain than the
 * one it is on: it signed nothing. No code says it: these come with -32600, -32602, -32603 and
 * 4902, the code of a chain that it does not know.
 */
export const elsewhere: ReadonlyArray<string> = [
  "chainid should be same as current chainid", // Rabby: a transaction, and typed data
  "chainid must match the network client", // MetaMask, in the code it checks a transaction with
  "must match the active chainid", // MetaMask: typed data
  "chain id mismatch", // Rainbow: typed data
  "does not match the current network chainid", // Ambire: typed data
  "does not match the chain id set on the extension", // Uniswap: a transaction, a batch, typed data
  "dapp changed chains while this request was pending", // Uniswap: approved after a switch
  "mismatched chainid", // Uniswap: the same, as it signs
];

/**
 * What a wallet writes, in lowercase, when its user said no and its code says something else.
 */
export const rejected: ReadonlyArray<string> = [
  "user rejected the request", // Rainbow, of a chain, with -32003. Rabby's words too
  "user denied transaction signature", // MetaMask, behind a library that gives its own code
];

/** Any of the texts, as whole words: "known transaction" is not in "unknown transaction type". */
const words = (texts: ReadonlyArray<string>, end = "\\b"): RegExp =>
  new RegExp(`\\b(?:${texts.join("|")})${end}`, "i");

// In this order: Erigon's "underpriced" is also in what others say of a replacement.
const wordings: ReadonlyArray<readonly [Refusal, RegExp]> = [
  // Where the message ends: "known transaction type" and "already known on-chain" say another
  // thing.
  ["alreadyKnown", words(texts.alreadyKnown, "\\W*$")],
  ["nonceTooLow", words(texts.nonceTooLow)],
  ["replacementUnderpriced", words(texts.replacementUnderpriced)],
  ["insufficientFunds", words(texts.insufficientFunds)],
  ["gasTooLow", words(texts.gasTooLow)],
  ["feeTooLow", words(texts.feeTooLow)],
  ["busy", words(texts.busy)],
  ["nonceTooHigh", words(texts.nonceTooHigh)],
];

const refusing = words([...unnamed, ...withoutDelegation]);
const undelegating = words(withoutDelegation);
const prompting = words(pending);
const empty = words(accountless);
const rejecting = words(rejected);
const mismatching = words(elsewhere);

/**
 * The error that the `data` of a wallet's error holds: the data itself, or what MetaMask's error
 * package puts there, `originalError` once and `cause` since its version 6.
 */
const innerOf = (data: unknown): unknown => {
  if (Predicate.hasProperty(data, "originalError")) return data.originalError;
  return Predicate.hasProperty(data, "cause") ? data.cause : data;
};

/**
 * What an error says: its message, and the one of the error it was made of. A wallet writes
 * "Internal JSON-RPC error." of its own, and puts what its node said in the `data`.
 */
const sentences = ({ message, data }: RpcError): ReadonlyArray<string> => {
  const inner = innerOf(data);
  return Predicate.hasProperty(inner, "message") && Predicate.isString(inner.message)
    ? [message, inner.message]
    : [message];
};

const says = (error: RpcError, words: RegExp): boolean =>
  sentences(error).some((sentence) => words.test(sentence));

/** The selectors of `Error(string)` and `Panic(uint256)`: no node writes them of its own. */
const REVERT_DATA = /^0x(?:08c379a0|4e487b71)/i;

/**
 * All that the `data` of an error holds, itself first: the errors a wallet and its node wrap, each
 * in the one before. Once each: an error may hold itself.
 */
const within = (data: unknown): ReadonlyArray<unknown> => {
  const found = new Set([data]);
  for (const layer of found) {
    if (!Predicate.isReadonlyObject(layer)) continue;
    for (const key of ["data", "originalError", "cause"]) {
      if (Predicate.hasProperty(layer, key)) found.add(layer[key]);
    }
  }
  return [...found];
};

/** The data of a revert an error holds. */
const revertIn = (data: unknown): Hex.Hex | undefined =>
  within(data).find(
    (layer): layer is Hex.Hex => Predicate.isString(layer) && REVERT_DATA.test(layer),
  );

/**
 * Whether an error says that a contract reverted, in the word or in the data, whatever its code.
 */
const saysReverted = (error: RpcError): boolean =>
  says(error, REVERT) ||
  revertIn(error.data) !== undefined ||
  (error.reason._tag === "ExecutionReverted" && (error.reason.data ?? "0x") !== "0x");

/**
 * Whether an error is the revert of a contract, whatever its code: its words are the contract's
 * then, and say nothing of the transaction. Moonbeam and Hardhat answer a revert with the code
 * of an internal error.
 */
const reverted = (error: RpcError): boolean =>
  error.reason._tag === "ExecutionReverted" || saysReverted(error);

/**
 * What the answer of a node says of the transaction it refused: its code, or else its words. A
 * wallet passes them on in its own error: in the message, or in the data. `undefined` for any
 * other failure.
 */
export const of = (failure: unknown): Refusal | undefined => {
  if (!Predicate.isTagged(failure, "RpcError")) return undefined;
  const error = failure as unknown as RpcError;
  if (!Predicate.isString(error.message) || error.reason === undefined) return undefined;
  if (reverted(error)) return undefined;
  return byCode[error.reason._tag] ?? wordings.find(([, words]) => says(error, words))?.[0];
};

/**
 * The codes of a request that never got to the pool: it was not read, or there is no such method.
 */
const unread: ReadonlySet<number> = new Set([
  codes.ParseError,
  codes.InvalidRequest,
  codes.InvalidParams,
  codes.MethodNotFound,
  codes.MethodNotSupported,
  // of `eth_sendRawTransactionSync` (EIP-7966): the node did not add it to its pool
  codes.TransactionNotReady,
  codes.NonceGap,
]);

/**
 * The codes clients refuse a transaction with. The first is also the one of an error that has none:
 * a replica of the OP Stack passes on, as it is, what its sequencer or the gateway before it said.
 */
const refusals: ReadonlySet<number> = new Set([
  codes.InvalidInput, // Geth, and what is made from it
  codes.TransactionRejected, // anvil, Hedera
  -32010, // Nethermind, Besu
  3, // zkSync
]);

/** What is said, under these codes, of a node that had no time, or was not reached. */
const LOST = new RegExp(
  [
    "time-?out|\\btimed? out\\b|^\\s*5\\d\\d\\b",
    "\\b(?:deadline|context cancell?ed|unavailable|busy|offline|(?:internal|server) error)\\b",
    "\\b(?:gateway|upstream|no response|EOF|connection|broken pipe|no such host|failed to publish)\\b",
  ].join("|"),
  "i",
);

/** Of `eth_sendRawTransactionSync`: the node waits less than it is asked to. Base, above 6 seconds. */
const TOO_LONG = /\btime-? ?out too long\b/i;

/**
 * Whether an error says in words that a transaction was refused, for a reason with no name here.
 * A wallet passes on the words of its node, under a code of its own.
 */
export const isUnnamed = (error: RpcError): boolean => !reverted(error) && says(error, refusing);

/**
 * Whether a node says that it takes no authorization: its chain does not have EIP-7702. The words
 * of a revert are those of a contract, and say nothing of the chain.
 */
export const isWithoutDelegation = (error: { readonly _tag: string }): boolean =>
  Predicate.isTagged(error, "RpcError") &&
  !reverted(error as RpcError) &&
  says(error as RpcError, undelegating);

/** The codes a bundler refuses an operation with (ERC-7769), the revert of its calls included. */
const isOfBundler = (code: number): boolean =>
  (code <= -32500 && code >= -32508) || code === -32521;

/** The failures of a transport that sent nothing. */
const unsent: ReadonlySet<string> = new Set(["Unserializable", "Closed", "WrongChain"]);

/**
 * Whether a failure of `method`, which sends, says that the transaction or the operation was not
 * taken.
 *
 * ```text
 * a refusal      words that are known, whatever the code. A revert, under -32000, -32003, -32010, 3
 *                the request never got to the pool: it could not be written, -32700, -32600, -32601,
 *                -32602, -32004, the server let nothing in: HTTP 401, 403, 429, or no connection
 *                was made: `isUntaken` of `transport/failures.ts`
 *                5 and 6, the two EIP-7966 has for a transaction that was not added to it
 *                of `eth_sendUserOperation` alone: -32500 to -32508, and -32521
 * isUnknown      -32000, -32003, -32010 or 3, in words that nobody knows. It is a refusal once the
 *                same bytes are refused so again, for about three seconds
 * no answer      the same four, in words of `LOST`: "timeout", "502 Bad Gateway", "EOF"
 *                any other code: -32603, -32002, -32005 and its words, -32011 to -32020, and those
 *                nobody knows
 *                the node was not reached, or what came back is no JSON-RPC
 * ```
 *
 * To take a refusal for silence costs two minutes. To take silence for a refusal may pay twice.
 */
export const isRefusal = (error: Error, method: string): boolean => {
  if (error._tag === "TransportError") return unsent.has(error.reason._tag) || isUntaken(error);
  // a limit without HTTP 429 may be that of a node behind the one that answers
  if (isUntaken(error) && (error.reason._tag !== "RateLimited" || error.http?.status === 429)) {
    return true;
  }
  if (of(error) !== undefined || isUnnamed(error) || unread.has(error.code)) return true;
  if (says(error, TOO_LONG)) return true;
  if (method === "eth_sendUserOperation" && isOfBundler(error.code)) return true;
  // the words of a revert are the contract's: the deadline in them is one of its own
  return refusals.has(error.code) && saysReverted(error);
};

/** Whether an error has a code of refusals, and words that say neither a refusal nor a loss. */
export const isUnknown = (error: Error): boolean =>
  error._tag === "RpcError" &&
  refusals.has(error.code) &&
  !isRefusal(error, "") &&
  !says(error, LOST);

/** What a node may say of a transaction that it has, or of a nonce that is used. */
const TWICE = /\b(?:nonce|sequence|already|duplicate)\b/i;

/**
 * Whether words that nobody knows may be those for a transaction that arrives a second time. Cosmos
 * chains say "invalid nonce; got 4, expected 5" and "account sequence mismatch".
 */
export const isMaybeTwice = (error: RpcError): boolean => isUnknown(error) && says(error, TWICE);

/** What is said, under any code, of a method that a server does not have or does not pass on. */
const NOT_SERVED = new RegExp(
  [
    "\\bmethod(?: \\S+)? (?:is not|not|does not|doesn't) (?:exist|found|supported|available|allowed|enabled|served)\\b",
    "\\b(?:unsupported|unknown|invalid) method\\b",
    "\\bnot served\\b",
  ].join("|"),
  "i",
);

/**
 * Whether a server does not take the question that `method` asks, and would not the next time: by
 * its code, in words, or by its HTTP status alone. After any other failure nobody knows what it
 * would have said.
 */
export const isUnasked = (error: Error, method: string): boolean => {
  if (isTransient(error)) return false;
  if (error._tag === "TransportError") return error.reason._tag === "HttpStatus";
  return unserved(error) || isRefusal(error, method) || says(error, NOT_SERVED);
};

/**
 * Whether a server says that it does not have a method: by its code, in words, or with HTTP 404 or
 * 501. One that refuses who asks, with 401, 402 or 403, may have it, and know the answer.
 */
export const isUnknownMethod = (error: Error): boolean => {
  if (error._tag === "RpcError") return unserved(error) || says(error, NOT_SERVED);
  const { reason } = error;
  return reason._tag === "HttpStatus" && (reason.status === 404 || reason.status === 501);
};

/**
 * What is written of a transaction that reverted in a block: by a node that mined it before it
 * answered, by web3.js, and by ethers and viem, which waited for the receipt. In their case: the
 * timelock of Compound says "Transaction execution reverted" of a call.
 */
const MINED = new RegExp(
  [
    "\\bwas mined\\b|\\breverted by the EVM\\b",
    "\\btransaction execution reverted\\b|\\breceipt=\\{", // ethers
    '\\b0x[0-9a-fA-F]{64}"? reverted\\b', // viem
  ].join("|"),
);

const HASH = /^0x[0-9a-f]{64}$/i;

/**
 * Whether the `data` of an error names a transaction, as Hardhat (`txHash`) and Ganache (`hash`) do
 * of one they mined. Of an estimate, Ganache gives an empty `hash`.
 */
const namesOne = (data: unknown): boolean =>
  within(data).some((layer) =>
    ["txHash", "transactionHash", "hash"].some((key) => {
      const hash = Predicate.hasProperty(layer, key) ? layer[key] : undefined;
      return Predicate.isString(hash) && HASH.test(hash);
    }),
  );

/**
 * The revert an error is, whatever its code, with its data when it holds any. Not of a transaction
 * that a wallet, or its node, waited for: it was sent, and is in a block.
 */
export const revertOf = (error: RpcError): { readonly data: Hex.Hex | undefined } | undefined => {
  if (!reverted(error) || says(error, MINED) || namesOne(error.data)) return undefined;
  const { reason, data } = error;
  return { data: (reason._tag === "ExecutionReverted" && reason.data) || revertIn(data) };
};

/**
 * What a provider of this library puts in the `data` of an error when nothing can have been sent,
 * and its code does not say it: the window of the wallet never opened, the relay was not reached.
 */
export const notSent = { sent: false } as const;

/** Whether a provider says so. */
export const saysNotSent = ({ data }: RpcError): boolean =>
  Predicate.hasProperty(data, "sent") && data.sent === false;

/**
 * Whether a wallet says that it already asks its user something: in its words, or by its code when
 * it is a provider of this library.
 */
export const isPending = (error: RpcError): boolean =>
  (!reverted(error) && says(error, prompting)) ||
  (error.reason._tag === "ResourceUnavailable" && saysNotSent(error));

/**
 * Whether a wallet says, in its words, that it is on another chain than what it is asked to sign.
 */
export const isElsewhere = (error: RpcError): boolean =>
  !reverted(error) && says(error, mismatching);

/** Whether a wallet says, in its words, that it holds no account to ask with. */
export const isAccountless = (error: RpcError): boolean => says(error, empty);

/** The code of WalletConnect for a user who said no. The one of EIP-1193 is 4001. */
const REJECTED = 5000;

/** Whether the user said no: by the code, or in the words of the wallet. */
export const isRejected = (error: RpcError): boolean =>
  error.reason._tag === "UserRejectedRequest" ||
  error.code === REJECTED ||
  (!reverted(error) && says(error, rejecting));
