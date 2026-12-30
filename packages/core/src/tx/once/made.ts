/** Waits for what is under a key, and frees the key when nothing of it was made. */
import { Effect, Result } from "effect";
import { about } from "../../contract/internal/error.ts";
import { TransportError } from "../../errors/TransportError.ts";
import { ask } from "../../internal/ask.ts";
import { lone } from "../../internal/beside.ts";
import { type Input, isCalls } from "../../internal/calls.ts";
import { isOf } from "../../internal/isOf.ts";
import * as Mark from "../../internal/mark.ts";
import { onChain } from "../../internal/onChain.ts";
import { Resends } from "../../internal/resends.ts";
import { Runs } from "../../internal/runs.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import { Broadcast } from "../../signer/local/broadcast.ts";
import type * as Transport from "../../transport/service.ts";
import { isOutcome, TxDropped, TxReverted } from "../errors.ts";
import { limited, timedOut } from "../limited.ts";
import type { Pending, SendOnceOptions } from "../Tx.ts";
import { settled } from "../wait.ts";
import { knownOf } from "../wait/known.ts";
import { placed } from "../wait/proof.ts";
import { alone } from "./alone.ts";
import { type Asked, Overtaken, type Refusal, type Service } from "./asked.ts";
import { type Sent, unanswered } from "./found.ts";
import * as Kept from "./kept.ts";
import { later, patiently } from "./writing.ts";

/**
 * Sends the bytes that were kept, when the node has no such transaction: the program may have stopped
 * before they left. They can be mined once. What refuses them says less than the wait that follows.
 */
const again = (
  { pending, raw }: Sent,
  takes: Effect.Effect<boolean | undefined>,
): Effect.Effect<void, Overtaken, Transport.Transport> => {
  if (raw === undefined || pending._tag !== "Transactions") return Effect.void;
  const [hash] = pending.hashes;
  return Effect.gen(function* () {
    // of a node that does not say, the wait asks again
    const known = yield* Effect.result(knownOf(hash!));
    if (Result.isFailure(known) || known.success !== undefined) return;
    const isMine = yield* takes;
    if (isMine === false) return yield* new Overtaken();
    if (isMine) {
      yield* Effect.ignore(
        Broadcast.use(({ send }): Effect.Effect<unknown, unknown, Transport.Transport> =>
          send(raw),
        ),
      );
    }
  });
};

/**
 * Fails when what was mined is the payment of another key. A wait takes the transaction that took a
 * nonce and does the same for the same one, sped up. It is another payment when its fees have the mark
 * of another key: this one was signed at that nonce, and can never be mined.
 */
const ownOf = Effect.fnUntraced(function* (
  key: string,
  pending: Pending,
  receipts: ReadonlyArray<Receipt.Receipt>,
) {
  // a signer that signs here says the nonce. The fees of a wallet are its own
  if (pending._tag !== "Transactions" || pending.nonces === undefined) return;
  const other = receipts.find(({ transactionHash }) => !pending.hashes.includes(transactionHash));
  if (other === undefined) return;
  const replacedBy = other.transactionHash;
  const taker = yield* ask(getTransactionByHash(replacedBy));
  if (taker === null || !isOf(replacedBy, taker.hash)) {
    return yield* new TransportError({
      reason: { _tag: "MalformedResponse", body: null },
      message: `The node has a receipt of the transaction ${replacedBy}, and not the transaction: nothing says whether it is this payment`,
    });
  }
  const mark = "maxFeePerGas" in taker ? Mark.read(taker) : undefined;
  if (mark === undefined || mark === Mark.of(key)) return;
  // a success is proven by nobody, and this one is a failure here: the calls are signed again
  yield* placed(other);
  const reason = { _tag: "Replaced" } as const;
  const transaction = pending.hashes[0]!;
  return yield* new TxDropped({ reason, transaction, replacedBy, receipts: [] });
});

/**
 * Whether a failure of a wait leaves nothing that was made: the calls may be signed again. Of calls
 * that run as one, the transaction may be a success: a smart account or a Safe reverts inside it, that
 * of a wallet too, and an account that lost its code runs none of its batch.
 */
const isUndone = (error: Refusal | Overtaken, pending: Pending): boolean =>
  isOutcome(error) &&
  (error.receipts.every(({ status }) => status === "reverted") ||
    ((pending._tag === "Handle" || pending.atomic === true || pending.hashes.length === 1) &&
      error instanceof TxReverted &&
      error.receipts.length === 1));

/** Gives the receipts of what was sent under the key, or is now. */
export const made: (
  once: Service,
  asked: Asked,
  input: Input,
  onSent: SendOnceOptions<any>["onSent"],
) => Effect.Effect<any, Refusal | Overtaken, any> = Effect.fnUntraced(
  function* (once, asked, input, onSent) {
    const calls = isCalls(input) ? input : [input];
    const { key, left, contents, ...options } = asked;
    const sent = yield* alone(once, asked, input);
    const { isAsked = false, mine, mined, pending } = sent;
    let { text } = sent;
    const { from, chainId } = pending;
    /** Whether what reverted can still run, as its signer said last. */
    let runs: Runs = "never";
    /**
     * Makes what is there of this run, before what it found is sent again. What it signed is already.
     * `undefined` of a store that does not say: nothing is sent again then.
     */
    const takes = Effect.gen(function* () {
      if (mine === undefined) return true;
      const done = yield* patiently(once.swap(key, text, mine));
      if (done) text = mine;
      return done;
    }).pipe(Effect.orElseSucceed(() => undefined));
    const waiting = onChain(chainId, `What was sent for "${key}"`, "wait for it").pipe(
      Effect.andThen(again(sent, takes)),
      Effect.andThen(
        onSent === undefined || isAsked ? Effect.void : Effect.suspend(() => onSent(pending)),
      ),
      // a smart account gives its operation to a bundler that has it not
      Effect.andThen(
        Effect.provideService(
          settled(pending, { calls }, options),
          Resends,
          Effect.map(takes, (done) => done === true),
        ),
      ),
      Effect.provideService(Runs, (id, now) => {
        if (pending._tag === "Handle" && id === pending.id) runs = now;
      }),
      Effect.tap((receipts) => ownOf(key, pending, receipts)),
      Effect.catchTag("TxLost", (lost) =>
        mined === undefined || lost.reason._tag !== "UnknownBatch"
          ? Effect.fail(lost)
          : // its signer knows nothing of it any more, and it gave receipts before: the node has them
            Effect.mapError(
              settled({ _tag: "Transactions", hashes: mined, from, chainId }, { calls }, options),
              () => lost,
            ),
      ),
    );
    const receipts: ReadonlyArray<Receipt.Receipt> = yield* limited(
      waiting,
      yield* left,
      ({ receipts }) => Effect.fail(timedOut({ left: pending, receipts })),
    ).pipe(
      Effect.mapError((error) => {
        if (
          error._tag === "RpcError" ||
          error._tag === "TransportError" ||
          error._tag === "SignerError"
        ) {
          return unanswered(pending, error);
        }
        return error instanceof TxReverted
          ? about(lone(error, calls.length === 1), calls[error.call ?? -1])
          : error;
      }),
      // another one may have freed it, and paid again: that is not touched
      Effect.tapError((error) => {
        if (!isUndone(error, pending)) return Effect.void;
        const reverted = Kept.toJson({ _tag: "Reverted", calls: contents, sent: pending });
        const now = runs === "never" ? undefined : reverted;
        return later(key, Effect.as(once.swap(key, text, now), true));
      }),
    );
    if (pending._tag === "Handle") {
      // the receipt of an operation is a part of one of its bundler: its signer alone tells which
      const hashes = pending.signed ? undefined : receipts.map((one) => one.transactionHash);
      const known = Kept.toJson({ _tag: "Sent", calls: contents, sent: pending, mined: hashes });
      if (known !== text) yield* later(key, Effect.as(once.swap(key, text, known), true));
    }
    return isCalls(input) ? receipts : receipts[0];
  },
);
