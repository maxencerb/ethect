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
 * - `"replacementUnderpriced"`: another transaction waits at that nonce, and this one does not pay
 *   enough more to take its place.
 *
 * After the first two the nonce is used. Any other refusal means the transaction went nowhere, and its nonce is free.
 */
export type Refusal = "nonceTooLow" | "alreadyKnown" | "replacementUnderpriced";

/** The clients whose words are known. */
export type Client = "geth" | "reth" | "erigon" | "nethermind" | "besu" | "anvil";

/**
 * What each client writes in the message of its error, in lowercase. A client
 * adds to it: Geth and reth the two nonces, Erigon the name of its import
 * result in front, Nethermind a detail after a comma.
 */
export const clients: Readonly<Record<Client, Readonly<Record<Refusal, ReadonlyArray<string>>>>> = {
  geth: {
    nonceTooLow: ["nonce too low"],
    alreadyKnown: ["already known"],
    replacementUnderpriced: ["replacement transaction underpriced"],
  },
  reth: {
    nonceTooLow: ["nonce too low"],
    alreadyKnown: ["already known"],
    replacementUnderpriced: ["replacement transaction underpriced"],
  },
  erigon: {
    nonceTooLow: ["nonce too low"],
    alreadyKnown: ["already known", "existing txn with same hash"],
    replacementUnderpriced: ["replacement transaction underpriced"],
  },
  // before it took Geth's words, Nethermind answered with the names of its own results
  nethermind: {
    nonceTooLow: ["nonce too low", "oldnonce"],
    alreadyKnown: ["already known", "alreadyknown"],
    replacementUnderpriced: ["replacement transaction underpriced"],
  },
  besu: {
    nonceTooLow: ["nonce too low"],
    alreadyKnown: ["known transaction"],
    replacementUnderpriced: ["replacement transaction underpriced"],
  },
  anvil: {
    nonceTooLow: ["nonce too low"],
    alreadyKnown: ["transaction already imported"],
    replacementUnderpriced: ["replacement transaction underpriced"],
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
  ["replacementUnderpriced", wording("replacementUnderpriced")],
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
