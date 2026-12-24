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
  | "feeTooLow";

/** What the codes of `eth_simulateV1` say: Besu, Geth and others use them for nothing else. */
const byCode: Partial<Record<Reason["_tag"], Refusal>> = {
  NonceTooLow: "nonceTooLow",
  InsufficientFunds: "insufficientFunds",
  IntrinsicGasTooLow: "gasTooLow",
  BaseFeeTooLow: "feeTooLow",
};

/** The clients whose words are known. */
export type Client = "geth" | "reth" | "erigon" | "nethermind" | "besu" | "anvil" | "zksync";

/**
 * What each client writes in the message of its error, in lowercase. A client adds to it: Geth
 * and reth the numbers, Erigon the name of its import result in front, Nethermind a detail
 * after a comma. A refusal a client is not listed with is one it does not make: Geth, Erigon
 * and Nethermind keep a transaction whose cap is below the base fee, and wait.
 */
export const clients: Readonly<
  Record<Client, Readonly<Partial<Record<Refusal, ReadonlyArray<string>>>>>
> = {
  geth: {
    alreadyKnown: ["already known"],
    nonceTooLow: ["nonce too low"],
    replacementUnderpriced: ["replacement transaction underpriced"],
    insufficientFunds: ["insufficient funds"],
    gasTooLow: ["intrinsic gas too low", "insufficient gas for floor data gas cost"],
    feeTooLow: ["transaction gas price below minimum"],
  },
  reth: {
    alreadyKnown: ["already known"],
    nonceTooLow: ["nonce too low"],
    replacementUnderpriced: ["replacement transaction underpriced"],
    insufficientFunds: ["insufficient funds", "outoffunds"],
    gasTooLow: ["intrinsic gas too low"],
    feeTooLow: ["transaction underpriced"],
  },
  erigon: {
    alreadyKnown: ["already known", "existing txn with same hash"],
    nonceTooLow: ["nonce too low"],
    replacementUnderpriced: ["could not replace existing tx"],
    insufficientFunds: ["insufficient funds"],
    gasTooLow: ["intrinsicgas"],
  },
  // before it took Geth's words, Nethermind answered with the names of its own results
  nethermind: {
    alreadyKnown: ["already known", "alreadyknown"],
    nonceTooLow: ["nonce too low", "oldnonce"],
    replacementUnderpriced: ["replacement transaction underpriced"],
    insufficientFunds: ["insufficient funds"],
    gasTooLow: ["intrinsic gas too low"],
  },
  besu: {
    alreadyKnown: ["known transaction"],
    nonceTooLow: ["nonce too low"],
    replacementUnderpriced: ["replacement transaction underpriced"],
    insufficientFunds: ["insufficient funds", "upfront gas cost exceeds account balance"],
    gasTooLow: ["intrinsic gas exceeds gas limit"],
    feeTooLow: ["gas price below configured minimum gas price"],
  },
  anvil: {
    alreadyKnown: ["transaction already imported"],
    nonceTooLow: ["nonce too low"],
    replacementUnderpriced: ["replacement transaction underpriced"],
    insufficientFunds: ["insufficient funds"],
    gasTooLow: ["intrinsic gas too low"],
    feeTooLow: ["max fee per gas less than block base fee"],
  },
  zksync: { insufficientFunds: ["insufficient funds"] },
};

/** The wallets whose words for a request that is already open are known. */
export type Wallet = "metamask" | "rabby" | "ambire";

/**
 * What each wallet writes, in lowercase, when it asks its user nothing because it is asking
 * something already. MetaMask's code for it is -32002, which it also gives for a node of its
 * own that is down, and for a token it cannot verify. The two others have codes that mean
 * something else: Rabby's, while a window of its own is open, is that of a user who refuses.
 */
export const wallets: Readonly<Record<Wallet, ReadonlyArray<string>>> = {
  metamask: ["already pending"],
  rabby: ["already processing", "after current approval resolve"],
  ambire: ["until the previous transaction is fully processed"],
};

/** Any of the texts, as whole words: Besu's "Known transaction" is not in "unknown transaction type". */
const words = (texts: ReadonlyArray<string>): RegExp =>
  new RegExp(`\\b(?:${[...new Set(texts)].join("|")})\\b`, "i");

const wording = (refusal: Refusal) =>
  [refusal, words(Object.values(clients).flatMap((client) => client[refusal] ?? []))] as const;

// In this order: reth's "transaction underpriced" is also in what is said of a replacement.
const wordings: ReadonlyArray<readonly [Refusal, RegExp]> = [
  wording("alreadyKnown"),
  wording("nonceTooLow"),
  wording("replacementUnderpriced"),
  wording("insufficientFunds"),
  wording("gasTooLow"),
  wording("feeTooLow"),
];

const prompting = words(Object.values(wallets).flat());

/**
 * Whether an error is the revert of a contract: its words are the contract's, and say nothing
 * of the transaction. A node may refuse a transaction with the code of a revert, with no data
 * and without the word (zkSync).
 */
const reverted = ({ reason, message }: RpcError): boolean =>
  reason._tag === "ExecutionReverted" &&
  ((reason.data ?? "0x") !== "0x" || /revert/i.test(message));

/**
 * What the answer of a node says of the transaction it refused: its code, or else its words. A
 * wallet passes them on in the message of its own error. `undefined` for any other failure.
 */
export const of = (failure: unknown): Refusal | undefined => {
  if (!Predicate.isTagged(failure, "RpcError")) return undefined;
  const error = failure as unknown as RpcError;
  if (!Predicate.isString(error.message) || error.reason === undefined) return undefined;
  if (reverted(error)) return undefined;
  return byCode[error.reason._tag] ?? wordings.find(([, texts]) => texts.test(error.message))?.[0];
};

/** Whether a wallet says, in its words, that it already asks its user something. */
export const isPending = ({ message }: RpcError): boolean => prompting.test(message);
