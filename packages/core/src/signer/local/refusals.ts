/**
 * What a node means when it refuses a signed transaction. A node says it in
 * words, not in a code, and each client has its own words: this is the one
 * place where the text of an error is read.
 */
import { Predicate } from "effect";

/**
 * The refusals a signer acts on.
 *
 * - `"nonceTooLow"`: the account already used the nonce.
 * - `"alreadyKnown"`: the node has this very transaction. It is no refusal: the
 *   transaction is where it was sent.
 * - `"busy"`: a node keeps one transaction on its way for an account that delegates
 *   (EIP-7702), or is about to, and has one already. It takes this one once the other is mined.
 *
 * Any other refusal means the transaction went nowhere, and its nonce is free.
 */
export type Refusal = "nonceTooLow" | "alreadyKnown" | "busy";

/** The clients whose words are known. */
export type Client = "geth" | "reth" | "erigon" | "nethermind" | "besu" | "anvil";

/** Geth's words for it, and reth's. */
const delegated = [
  "in-flight transaction limit reached for delegated accounts",
  "gapped-nonce tx from delegated accounts",
  "authority already reserved",
];

/**
 * What each client writes in the message of its error, in lowercase. A client
 * adds to it: Geth and reth the two nonces, Erigon the name of its import
 * result in front, Nethermind a detail after a comma. A client with no word for one of them does
 * not refuse so.
 */
export const clients: Readonly<Record<Client, Readonly<Record<Refusal, ReadonlyArray<string>>>>> = {
  geth: { nonceTooLow: ["nonce too low"], alreadyKnown: ["already known"], busy: delegated },
  reth: { nonceTooLow: ["nonce too low"], alreadyKnown: ["already known"], busy: delegated },
  erigon: {
    nonceTooLow: ["nonce too low"],
    alreadyKnown: ["already known", "existing txn with same hash"],
    busy: [
      "in-flight transaction limit reached for delegated account",
      "gapped-nonce transaction from delegated account",
      "authority already reserved",
    ],
  },
  // before it took Geth's words, Nethermind answered with the names of its own results
  nethermind: {
    nonceTooLow: ["nonce too low", "oldnonce"],
    alreadyKnown: ["already known", "alreadyknown"],
    busy: [
      "delegation nonce gap",
      "delegation authority has pending transaction",
      "notcurrentnoncefordelegation",
      "delegatorhaspendingtx",
    ],
  },
  besu: {
    nonceTooLow: ["nonce too low"],
    alreadyKnown: ["known transaction"],
    busy: ["delegation authority has pending transactions"],
  },
  // it queues what the others refuse
  anvil: {
    nonceTooLow: ["nonce too low"],
    alreadyKnown: ["transaction already imported"],
    busy: [],
  },
};

/**
 * The words of every client for one refusal, as whole words: Besu's "Known
 * transaction" is not in "unknown transaction type".
 */
const wording = (refusal: Refusal): RegExp =>
  new RegExp(
    `\\b(?:${[...new Set(Object.values(clients).flatMap((client) => client[refusal]))].join("|")})\\b`,
    "i",
  );

const wordings: ReadonlyArray<readonly [Refusal, RegExp]> = [
  ["alreadyKnown", wording("alreadyKnown")],
  ["nonceTooLow", wording("nonceTooLow")],
  ["busy", wording("busy")],
];

/**
 * Which of them a failure is: the answer of a node, an `RpcError`, whose
 * message holds the words of one. `undefined` for any other failure.
 */
export const of = (failure: unknown): Refusal | undefined => {
  if (!Predicate.isTagged(failure, "RpcError") || !Predicate.hasProperty(failure, "message")) {
    return undefined;
  }
  const { message } = failure;
  if (!Predicate.isString(message)) return undefined;
  return wordings.find(([, words]) => words.test(message))?.[0];
};
