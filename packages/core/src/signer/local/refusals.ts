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
 * - `"busy"`: something of the account is on its way that this one cannot wait beside. A node keeps
 *   one transaction for an account that delegates (EIP-7702), or is about to, and never one with
 *   blobs (EIP-4844) beside one without. It takes this one once the other is mined.
 * - `"nonceTooHigh"`: the transaction before this one is not there. A node holds one that waits
 *   for another, unless it carries blobs: it takes that one once the other has arrived.
 *
 * Any other refusal means the transaction went nowhere, and its nonce is free.
 */
export type Refusal = "nonceTooLow" | "alreadyKnown" | "busy" | "nonceTooHigh";

/** What a client writes for each of them. */
type Words = Readonly<Record<Refusal, ReadonlyArray<string>>>;

/** The clients whose words are known. */
export type Client = "geth" | "reth" | "erigon" | "nethermind" | "besu" | "anvil";

/**
 * Geth's words, which others write too. Those of `busy` are the parts they have in common:
 *
 * ```text
 * in-flight transaction limit reached for delegated accounts   the account delegates
 * gapped-nonce tx from delegated accounts                      the same, and a nonce is missing
 * authority already reserved                                   an account the transaction names
 * address already reserved                                     blobs, beside none, or the reverse
 * ```
 *
 * It says of blobs past a gap "nonce too high: tx nonce 8, gapped nonce 7".
 */
const geth: Words = {
  nonceTooLow: ["nonce too low"],
  alreadyKnown: ["already known"],
  busy: ["in-flight transaction limit", "gapped-nonce", "already reserved"],
  nonceTooHigh: ["nonce too high"],
};

/**
 * What each client writes in the message of its error, in lowercase. A client
 * adds to it: Geth and reth the two nonces, Erigon the name of its import
 * result in front, Nethermind a detail after a comma. A client with no word for one of them does
 * not refuse so.
 */
export const clients: Readonly<Record<Client, Words>> = {
  geth,
  reth: { ...geth, busy: [...geth.busy, "conflicts with existing transaction"] },
  erigon: {
    ...geth,
    alreadyKnown: [...geth.alreadyKnown, "existing txn with same hash"],
    nonceTooHigh: ["nonce-gapped blob transaction"],
  },
  // before it took Geth's words, Nethermind answered with the names of its own results
  nethermind: {
    ...geth,
    nonceTooLow: [...geth.nonceTooLow, "oldnonce"],
    alreadyKnown: [...geth.alreadyKnown, "alreadyknown"],
    busy: [
      "delegation nonce gap",
      "delegation authority has pending transaction",
      "notcurrentnoncefordelegation",
      "delegatorhaspendingtx",
      "pending transaction type conflict",
      "pendingtxsofconflictingtype",
    ],
  },
  besu: {
    ...geth,
    alreadyKnown: ["known transaction"],
    busy: ["delegation authority has pending transactions"],
    // it holds blobs past a gap
    nonceTooHigh: [],
  },
  // it queues what the others refuse
  anvil: {
    ...geth,
    alreadyKnown: ["transaction already imported"],
    busy: [],
    nonceTooHigh: [],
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
  ["nonceTooHigh", wording("nonceTooHigh")],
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
