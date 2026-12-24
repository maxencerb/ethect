/**
 * When nobody has a transaction any more. The silence of the node for two minutes ends the wait of
 * any transaction, whoever signed it, unless somebody vouches for it.
 *
 * ```text
 * the node has it, or one that    eth_getTransactionByHash. Asked when the node says who sent it, or
 * its signer sent in its place    at the 2nd head when a pending said so, then every 2 minutes
 * its signer vouches for it, in   it has just seen the node take the bytes, or count the nonce as
 * this program and on this        taken. Or it is sending something at that nonce now. Or a
 * transport                       `Tx.Broadcast` of the program took it: this node is not where it
 *                                 is, and nothing here ends the wait
 *                                                                      signer/local/counter.ts
 * nobody does                     at 3 heads in a row, and for 2 minutes             → lost
 *   its signer saw the node       the same, and the refusal is the cause
 *   refuse it
 * ```
 */
import { Effect } from "effect";
import * as Lookout from "../../internal/lookout.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { isKnown } from "./known.ts";
import { FORGOTTEN, isSure, seen } from "./signs.ts";
import type { Followed, Look } from "./standing.ts";

const isVouchedFor = (word: Lookout.Word | undefined): word is "here" | "elsewhere" =>
  word === "here" || word === "elsewhere";

/** Whether the signer that sent a transaction from this program says that it is on its way. */
export const isHeld = ({ hash, sent }: Followed): Effect.Effect<boolean, never, Transport> =>
  Effect.map(Lookout.word(hash, sent), isVouchedFor);

/** The node has neither the transaction nor its receipt. */
const unknown = (
  { forgotten: before, ...tx }: Followed,
  { waited }: Look,
  word: Lookout.Word | undefined,
): Followed => {
  if (isVouchedFor(word)) return tx;
  const forgotten = seen(before, waited);
  if (!isSure(forgotten, waited, FORGOTTEN)) return { ...tx, forgotten };
  const lost = { reason: { _tag: "UnknownTransaction" }, transaction: tx.hash } as const;
  return { ...tx, forgotten, lost: word === undefined ? lost : { ...lost, cause: word } };
};

/**
 * A transaction nobody said the sender of: the node was asked for it a moment ago, and has none.
 */
export const unheard = (tx: Followed, look: Look): Effect.Effect<Followed, never, Transport> =>
  Effect.map(Lookout.word(tx.hash, tx.sent), (word) => unknown(tx, look, word));

/** A transaction whose nonce is free. The node is asked for it when nobody else has said a word. */
export const unmined = Effect.fnUntraced(function* (
  tx: Followed,
  look: Look,
  /** Whether this is the first head it is absent at: the next one may have it. */
  isFirst: boolean,
): Effect.fn.Return<Followed, Error, Transport> {
  const { hash, sent, heard } = tx;
  const word = yield* Lookout.word(hash, sent);
  const isEarly = heard === undefined ? isFirst : look.waited - heard < FORGOTTEN.lasting;
  if (isVouchedFor(word) || (word === undefined && isEarly)) {
    return { ...tx, forgotten: undefined };
  }
  if (yield* isKnown(tx)) {
    return { ...tx, forgotten: undefined, heard: look.waited };
  }
  return unknown(tx, look, word);
});
