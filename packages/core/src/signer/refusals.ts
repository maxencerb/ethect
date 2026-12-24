/**
 * What a node means when it refuses a transaction, and what a wallet means when it will not
 * ask its user. A few of them say it with a code. The others say it in words, and each has its
 * own: this is the one place where the text of an error is read. Words that are not here are
 * not guessed: the error stays what it is.
 */
import { Predicate } from "effect";
import type { Reason, RpcError } from "../errors/RpcError.ts";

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
 * - `"busy"`: a node keeps one transaction on its way for an account that delegates (EIP-7702), or
 *   is about to, and has one already. It takes this one once the other is mined.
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
  | "busy";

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
  ],
  nonceTooLow: [
    "nonce too low", // all of them, but ethrex
    "nonce for account too low", // ethrex
    "oldnonce", // Nethermind, before
  ],
  replacementUnderpriced: [
    "replacement transaction underpriced", // all but Erigon, which says it of a blob transaction
    "could not replace existing tx", // Erigon
    "replacementnotallowed", // Nethermind, before
  ],
  insufficientFunds: [
    "insufficient funds", // all of them
    "insufficientfunds", // Nethermind, before
    "outoffunds", // reth, from its EVM
    "upfront gas cost exceeds account balance", // Besu
  ],
  gasTooLow: [
    "intrinsic gas too low", // Geth, reth, Nethermind, anvil, Frontier
    "insufficient gas for floor data gas cost", // Geth
    "intrinsicgas", // Erigon
    "intrinsic gas exceeds gas limit", // Besu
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
  ],
  // anvil has none: it queues what the others refuse
  busy: [
    "in-flight transaction limit reached for delegated accounts", // Geth, reth
    "in-flight transaction limit reached for delegated account", // Erigon
    "gapped-nonce tx from delegated accounts", // Geth, reth
    "gapped-nonce transaction from delegated account", // Erigon
    "authority already reserved", // Geth, reth, Erigon
    "delegation nonce gap", // Nethermind
    "delegation authority has pending transaction", // Nethermind
    "delegation authority has pending transactions", // Besu
    "notcurrentnoncefordelegation", // Nethermind, before
    "delegatorhaspendingtx", // Nethermind, before
  ],
};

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

/** Any of the texts, as whole words: "known transaction" is not in "unknown transaction type". */
const words = (texts: ReadonlyArray<string>, end = "\\b"): RegExp =>
  new RegExp(`\\b(?:${texts.join("|")})${end}`, "i");

// In this order: Erigon's "underpriced" is also in what is said of a replacement.
const wordings: ReadonlyArray<readonly [Refusal, RegExp]> = [
  // Where the message ends: "known transaction type" and "already known on-chain" say another thing.
  ["alreadyKnown", words(texts.alreadyKnown, "\\W*$")],
  ["nonceTooLow", words(texts.nonceTooLow)],
  ["replacementUnderpriced", words(texts.replacementUnderpriced)],
  ["insufficientFunds", words(texts.insufficientFunds)],
  ["gasTooLow", words(texts.gasTooLow)],
  ["feeTooLow", words(texts.feeTooLow)],
  ["busy", words(texts.busy)],
];

const prompting = words(pending);
const empty = words(accountless);

/** The word in a sentence. An app may have it in its address, which MetaMask writes in some. */
const REVERTED = /(?:^|[^/.])revert/i;

/** The selectors of `Error(string)` and `Panic(uint256)`: no node writes them of its own. */
const REVERT = /^0x(?:08c379a0|4e487b71)/i;

/** Whether an error holds the data of a revert: as its `data`, or in the error a wallet wraps. */
const holdsRevert = (data: unknown): boolean =>
  Predicate.isString(data)
    ? REVERT.test(data)
    : Predicate.hasProperty(data, "data") && holdsRevert(data.data);

/**
 * Whether an error is the revert of a contract, whatever its code: its words are the contract's
 * then, and say nothing of the transaction. Moonbeam and Hardhat answer a revert with the code
 * of an internal error.
 *
 * zkSync refuses a transaction with the code of a revert, with no data and without the word. Its
 * own sentence is what tells the two apart.
 */
const reverted = ({ reason, message, data }: RpcError): boolean =>
  REVERTED.test(message) ||
  holdsRevert(data) ||
  (reason._tag === "ExecutionReverted" &&
    ((reason.data ?? "0x") !== "0x" || !/\binsufficient funds for gas\b/i.test(message)));

/**
 * What the answer of a node says of the transaction it refused: its code, or else its words. A
 * wallet passes them on in the message of its own error. `undefined` for any other failure.
 */
export const of = (failure: unknown): Refusal | undefined => {
  if (!Predicate.isTagged(failure, "RpcError")) return undefined;
  const error = failure as unknown as RpcError;
  if (!Predicate.isString(error.message) || error.reason === undefined) return undefined;
  if (reverted(error)) return undefined;
  return byCode[error.reason._tag] ?? wordings.find(([, words]) => words.test(error.message))?.[0];
};

/** Whether a wallet says, in its words, that it already asks its user something. */
export const isPending = (error: RpcError): boolean =>
  !reverted(error) && prompting.test(error.message);

/** Whether a wallet says, in its words, that it holds no account to ask with. */
export const isAccountless = (error: RpcError): boolean => empty.test(error.message);
