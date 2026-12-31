/**
 * The nonce counters of the signers that sign here: one per transport, chain and account.
 *
 * What a counter guarantees, whatever the node answers and wherever a send is cut:
 *
 *  1. Two sends are never handed the same nonce at once.
 *  2. At one nonce, one send at a time is on its way: what is there is looked at when its turn comes.
 *  3. The next nonce is the lowest one given back, or else the first above all that is known of: the
 *     node's count with what is pending, what was sent and is not over, what a send has, and what a
 *     wait saw mined.
 *  4. The node's count is read once, and again when something puts the counter in doubt.
 *  5. A nonce is given back when nothing was sent at it, and by whoever has it last.
 *  6. The bytes of an accepted transaction are kept until it is over, to send them again if the node
 *     forgets it: once it is mined, for 64 nonces more, since a reorg takes blocks back.
 *  7. They are forgotten from the moment the program may sign the payment again: another one is
 *     mined there, it reverted, it is lost, or something is sent in its place.
 *  8. A send cut before the node answered is never sent again by the counter, except a replacement
 *     by `Tx.speedUp` or `Tx.cancel`. Those keep their nonce. For any other send that left, the nonce
 *     is held until the node says it has nothing there after 3 seconds. Without an answer, only a
 *     send at a nonce its program set can go.
 *  9. Nothing replaces a transaction where something was mined once, where something else was sent
 *     since, or where another send has the nonce.
 * 10. A transaction in which the account authorizes (EIP-7702) has the nonces after its own too: they
 *     are nobody else's until it is over, or another one takes its place.
 *
 * ```text
 * is it there?         eth_getTransactionByHash of what was cut, with each count that is not past it
 *   yes                its nonces are nobody else's
 *   no                 they are given back
 *   no answer          the count is not known either
 * ```
 *
 * `counter/state.ts` is what a counter holds, `free.ts` the nonces that are free, `count.ts` the
 * node's count and what was cut, and `going.ts` what is on its way.
 */
export {
  type Sent,
  type Gap,
  type Counter,
  of,
  inDoubt,
  doubt,
  authorOf,
  isShown,
  isCut,
  isAwaited,
  allAt,
  hashesAt,
} from "./counter/state.ts";
export {
  take,
  release,
  isUnsent,
  mined,
  unauthorize,
  unexplained,
  forget,
  word,
  over,
  claim,
} from "./counter/free.ts";
export { read, settle, peek, reset, delegates, gaps } from "./counter/count.ts";
export { isRefused, type Sending, at, inHole, instead, used } from "./counter/going.ts";
