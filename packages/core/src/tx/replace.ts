/**
 * Sending something in the place of what is not mined yet, at the same nonce: only one of the two
 * is ever mined.
 *
 * ```text
 * speedUp   what was sent last at each nonce, with more fees. The first transaction first
 * cancel    an empty transaction of the account to itself. The last transaction first: what is
 *           left when one is refused is the start of the list
 *
 * a handle, or a pending with no `calls`                   → TxUnsupported Replacement
 * several transactions: the account and the chain          as `Sender.replace` checks them
 * the fees, together, and none when they are all given
 *   eth_getBlockByNumber, eth_maxPriorityFeePerGas         replace/raise.ts
 * several transactions
 *   eth_getTransactionCount(account, "latest")             the nonces that are used are left alone
 *   eth_getTransactionReceipt, for each of those           what they paid, under a `maxFee`
 * then, for each nonce, with `onSigned` before the bytes leave
 *   Sender.replace        eth_sendRawTransaction           its hash, or nothing: the nonce is used
 *     underpriced, with no `fees` given                    once more, for Besu: replace/raise.ts
 *     refused after others went out                        → TxPartial
 *
 * with a `timeout`: limited.ts                           → TxLost. Its pending has what stands at
 *                                                        each nonce, and what was about to
 * ```
 *
 * The pending stands for its calls all along. `hashes` and `contents` are of the calls, `calls`
 * and `fields` of what was sent last, and `others` has the hash of all the rest: `Tx.wait` finds
 * which one was mined, and says what became of the calls.
 */
import { Effect, Result } from "effect";
import type * as Call from "../call/Call.ts";
import { ask } from "../internal/ask.ts";
import { contentOf, empty } from "../internal/content.ts";
import { smaller } from "../internal/bigint.ts";
import { blobbed } from "../internal/fields.ts";
import { saidOf } from "../internal/inChain.ts";
import { asking, leaves, relaying } from "../internal/limit.ts";
import { merge } from "../internal/merge.ts";
import type * as Hash from "../primitives/Hash.ts";
import { getTransactionCount } from "../rpc/namespaces/eth/state.ts";
import { SignerError, type SignerRejected } from "../signer/errors.ts";
import { ownOf } from "../signer/local/authorizations.ts";
import * as Market from "../signer/local/fees.ts";
import { onChain } from "../signer/onChain.ts";
import { Sender, type Signed } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import { TxLost, TxPartial, TxUnsupported, wrongMaxima } from "./errors.ts";
import { limited, type Reached } from "./limited.ts";
import { nonceAt } from "./nonceAt.ts";
import { checked as handed, raised as failing, saving } from "./onSigned.ts";
import { Options } from "./options.ts";
import { raise, raiseMore, under } from "./replace/raise.ts";
import type { Fields, OnSigned, Pending, ReplaceOptions, Transactions } from "./Tx.ts";
import { besideSend } from "./unsent.ts";

/** What stands at one nonce of a pending. */
interface Placed {
  readonly index: number;
  /** What was sent last, and what it went out with. */
  readonly call: Call.Encoded;
  readonly fields: Fields & { readonly nonce: number; readonly gas: bigint };
  /** What the pending stands for there. */
  readonly content: Hash.Hash;
}

/** What to send at a nonce, and what may wait there. */
interface Instead {
  readonly call: Call.Encoded;
  readonly fields: Placed["fields"];
  readonly replaces: ReadonlyArray<Hash.Hash>;
}

/** What a call does with the fields it is sent with, as one hash. */
const contentWith = (call: Call.Encoded, fields: Fields) => contentOf({ ...call, ...fields });

const unsupported = (message: string) =>
  new TxUnsupported({ reason: { _tag: "Replacement" }, message });

/**
 * What was sent at each nonce. None when the pending does not say it all: a wallet's says a hash.
 */
const placesOf = (pending: Transactions) => {
  const { hashes, fields, calls, contents } = pending;
  const places = hashes.flatMap((_, index): ReadonlyArray<Placed> => {
    const call = calls?.[index];
    const { gas, nonce: _nonce, ...others } = fields?.[index] ?? {};
    const nonce = nonceAt(pending, index);
    if (call === undefined || gas === undefined || nonce === undefined) return [];
    const sent = { ...others, nonce, gas };
    return [{ index, call, content: contents?.[index] ?? contentWith(call, sent), fields: sent }];
  });
  return places.length === hashes.length ? places : undefined;
};

/**
 * A node takes only another transaction with blobs in the place of one with blobs, for twice each
 * of its three fees, and a pending does not hold the blobs.
 */
const withBlobs = ({ fields }: Placed): TxUnsupported | undefined =>
  blobbed(fields)
    ? unsupported(
        "This transaction carries blobs, and a pending does not hold them. Send the call again with its `sidecar`, at the same nonce, for twice each of its three fees",
      )
    : undefined;

/**
 * A transaction in which its account delegates (EIP-7702) takes two nonces. An empty one takes the
 * first: what was sent after both would wait for the second, and whoever saw the authorization
 * could still use it there.
 */
const withDelegation = (
  { fields }: Placed,
  { from, chainId }: Transactions,
): TxUnsupported | undefined =>
  Result.getOrElse(ownOf(from, chainId, fields), () => []).length > 0
    ? unsupported(
        "The account delegates in this transaction, which takes two nonces, and a cancellation takes one: what was sent after it would wait. `Tx.speedUp` can send it again",
      )
    : undefined;

/** A list of a pending, one per transaction, with another value for one of them. */
const withOne = <A>(
  length: number,
  valueOf: (index: number) => A,
  at: number,
  value: A,
): ReadonlyArray<A> =>
  Array.from({ length }, (_, index) => (index === at ? value : valueOf(index)));

/** The pending, once something else was sent at one of its nonces. */
const after = (
  pending: Transactions,
  places: ReadonlyArray<Placed>,
  { index, content }: Placed,
  { call, fields }: Instead,
  hash: Hash.Hash,
): Transactions => {
  const { hashes, others } = pending;
  const { length } = hashes;
  const before = others?.[index] ?? [];
  const latest = hashes[index]!;
  // the same bytes as one of them: the node had it
  if (hash === latest || before.includes(hash)) return pending;
  // the hash of a call is the last one that makes it, and never one that cancels it
  const makesIt = contentWith(call, fields) === content;
  return {
    ...pending,
    hashes: withOne(length, (at) => hashes[at]!, index, makesIt ? hash : latest),
    others: withOne(length, (at) => others?.[at] ?? [], index, [
      ...before,
      makesIt ? latest : hash,
    ]),
    nonces: places.map((place) => place.fields.nonce),
    fields: withOne(length, (at) => pending.fields?.[at] ?? {}, index, fields),
    contents: places.map((place) => place.content),
    calls: withOne(length, (at) => pending.calls?.[at] ?? places[at]!.call, index, call),
  };
};

/** The options for one place, whose `maxGasPrice` is what the others leave of a `maxFee`. */
const held = (
  options: ReplaceOptions,
  { gas }: Placed["fields"],
  costs: ReadonlyArray<bigint>,
  at: number,
): ReplaceOptions => {
  const { maxGasPrice, maxFee } = options;
  if (maxFee === undefined || gas === 0n) return options;
  const others = costs.reduce((sum, cost, index) => (index === at ? sum : sum + cost), 0n);
  return { ...options, maxGasPrice: smaller((maxFee - others) / gas, maxGasPrice) };
};

/**
 * What was paid at a nonce that is used, by whichever was mined there. At the most, when the node has
 * the receipt of none.
 */
const paidAt = (
  { hashes, others }: Transactions,
  { index, fields }: Placed,
): Effect.Effect<bigint, Transport.Error, Transport.Transport> =>
  Effect.map(
    Effect.forEach([hashes[index]!, ...(others?.[index] ?? [])], saidOf, {
      concurrency: "unbounded",
    }),
    (receipts) => {
      const receipt = receipts.find((receipt) => receipt !== undefined);
      return receipt ? Market.paidOf(receipt, fields) : Market.mostOf(fields);
    },
  );

/** Whether a signer can send for the account of a pending, on the chain in context. */
const checked = Effect.fnUntraced(function* (
  signer: Sender["Service"],
  { from, chainId }: Transactions,
) {
  if (!(yield* signer.accounts).includes(from)) {
    return yield* new SignerError({
      reason: { _tag: "Unauthorized" },
      message: `The signer does not hold the account ${from}`,
    });
  }
  yield* onChain(chainId);
});

/** Sends `insteadOf` each transaction something else at its nonce, in the order given. */
const replacing = (
  ordered: (places: ReadonlyArray<Placed>) => ReadonlyArray<Placed>,
  insteadOf: (place: Placed, pending: Transactions) => Omit<Instead, "fields">,
  impossible: (place: Placed, pending: Transactions) => TxUnsupported | undefined,
): typeof speedUp => {
  const replace = Effect.fnUntraced(function* (
    pending: Pending,
    options: ReplaceOptions & OnSigned<unknown, any> = {},
  ) {
    const wrong = wrongMaxima(options);
    if (wrong !== undefined) return yield* wrong;
    const signer = yield* Sender;
    if (pending._tag === "Handle") {
      return yield* unsupported(
        "This is a batch or an operation: it has no nonce that this program can take. Speed it up or cancel it in the wallet. `Tx.wait` follows it",
      );
    }
    const places = placesOf(pending);
    if (places === undefined) {
      return yield* unsupported(
        "This pending does not hold the call that was sent, so it cannot be sent again: a wallet sent it, or it was stored without its `calls`. `Tx.wait` still follows it",
      );
    }
    const { from, chainId } = pending;
    const refused = places
      .map((place) => impossible(place, pending))
      .find((why) => why !== undefined);
    if (refused !== undefined) return yield* refused;
    yield* handed(signer, { onSigned: options.onSigned }, Effect.succeed(from));
    const save = yield* saving(options.onSigned);
    // the count of another chain, or of an account that is not held, says nothing of these
    if (places.length > 1) yield* checked(signer, pending);
    const market = yield* Market.market;
    // Of a list, what is mined is left alone: nothing is signed for it, nor is its raise in the
    // way.
    const used = places.length > 1 ? ask(getTransactionCount(from, "latest")) : Effect.succeed(0);
    const raises = Effect.forEach(places, ({ fields }) =>
      Effect.result(raise(fields, options, market)),
    );
    const [count, raised] = yield* Effect.all([used, raises], { concurrency: "unbounded" });
    const left = ordered(places).filter(({ fields }) => fields.nonce >= count);
    // what is mined of a list is in its `maxFee` too
    const over = options.maxFee === undefined || left.length === 0 ? [] : places;
    const paid = yield* Effect.forEach(
      over.filter(({ fields }) => fields.nonce < count),
      (place) => paidAt(pending, place),
      { concurrency: "unbounded" },
    );
    const mined = paid.reduce((sum, fee) => sum + fee, 0n);
    // every raise is known before anything is sent, and all of them together fit
    const each = yield* Effect.forEach(left, ({ index }) => Effect.fromResult(raised[index]!));
    const most = yield* under(
      left.map(({ fields }) => fields),
      each,
      options,
      market,
      mined,
    );
    const instead = left.map((place, at): readonly [Placed, Instead] => {
      const { nonce, gas } = place.fields;
      const fees = most[at]!;
      const { call, replaces } = insteadOf(place, pending);
      const isSame = call === place.call;
      const { accessList, authorizationList, type } = place.fields;
      const kept = {
        ...(isSame && accessList !== undefined && { accessList }),
        ...(isSame && authorizationList !== undefined && { authorizationList }),
        ...(isSame && type !== undefined && { type }),
      };
      return [place, { call, replaces, fields: { nonce, gas, ...fees, ...kept } }];
    });
    /** What each one takes at the most. */
    const costs = instead.map(([, { fields }]) => Market.mostOf(fields));
    let sent: Transactions = pending;
    for (const [at, [place, { call, fields, replaces }]] of instead.entries()) {
      let paid = fields;
      const kind = contentWith(call, fields) === place.content ? "raise" : "cancel";
      const saves = save && {
        onSigned: (signed: Signed) => save(signed, { call: place.index, kind }),
      };
      const replaced = (by: Hash.Hash) =>
        after(sent, places, place, { call, fields: paid, replaces }, by);
      // for a time limit: what it was asked for stands beside what was there, from before it leaves
      const sending = Effect.suspend(() =>
        asking(signer, "replace", { call, from, chainId, fields: paid, replaces, ...saves }),
      ).pipe(
        relaying((left) =>
          left !== "unnamed" && left._tag === "Transactions" ? replaced(left.hashes[0]!) : sent,
        ),
        Effect.tapError(() => leaves(sent)),
      );
      const hash = yield* sending.pipe(
        Effect.catchIf(
          (error) => error._tag === "SignerError" && error.reason._tag === "ReplacementUnderpriced",
          (refused) =>
            Effect.flatMap(
              raiseMore(fields, held(options, fields, [...costs, mined], at), market),
              (fees) => {
                if (fees === undefined) return Effect.fail(refused);
                paid = { ...fields, ...fees };
                costs[at] = Market.mostOf(paid);
                return sending;
              },
            ),
        ),
        Effect.mapError((cause) =>
          sent === pending
            ? cause
            : // every call went out before: whoever sends the calls from `failedAt` on sends none
              new TxPartial({ sent, receipts: [], failedAt: places.length, cause }),
        ),
      );
      if (hash !== undefined) sent = replaced(hash);
    }
    return sent;
  });
  return (pending, given) =>
    Effect.flatMap(Options, ({ timeout, maxGasPrice, maxFee }) => {
      const options = merge({ timeout, maxGasPrice, maxFee }, given);
      const over = Effect.fnUntraced(function* ({ left }: Reached) {
        // what was sent before is out all along
        const stands = typeof left === "string" ? pending : left;
        const reason = { _tag: "TimedOut" } as const;
        return yield* new TxLost({ reason, pending: stands, receipts: [] });
      });
      return besideSend(failing(limited(replace(pending, options), options.timeout, over)));
    }) as never;
};

/**
 * Sends what waits to be mined again, with more fees, at the same nonce: one of the two is mined.
 * What is mined already is left alone.
 *
 * By default each fee rises by an eighth plus one wei, or to what the node suggests if higher,
 * within `maxGasPrice` and `maxFee`. `fees` of your own that are above one fail with a `Signer.Error`, and so
 * does a raise that has no room under `maxFee`: nothing is signed, and what was sent stands. Since one
 * of the two is mined, `maxFee` is for the new one alone, with what is mined of a list. After a
 * {@link cancel}, it is the cancellation that is sped up.
 */
export const speedUp: <E = never, R = never>(
  pending: Pending,
  options?: ReplaceOptions & OnSigned<E, R>,
) => Effect.Effect<
  Transactions,
  SignerRejected | TxUnsupported | TxLost | TxPartial | SignerError | Transport.Error | NoInfer<E>,
  Sender | Transport.Transport | NoInfer<R>
> = replacing(
  (places) => places,
  ({ call, fields }) => ({ call, replaces: [contentWith(call, fields)] }),
  withBlobs,
);

/**
 * Sends an empty transaction in the place of what waits to be mined. It is a race: `Tx.wait` of
 * the pending it gives says which one was mined. It gives the receipts of the calls, or fails with
 * `Tx.Dropped`, reason `Cancelled`.
 *
 * It pays what a {@link speedUp} pays, under the same `maxGasPrice` and `maxFee`.
 */
export const cancel: <E = never, R = never>(
  pending: Pending,
  options?: ReplaceOptions & OnSigned<E, R>,
) => Effect.Effect<
  Transactions,
  SignerRejected | TxUnsupported | TxLost | TxPartial | SignerError | Transport.Error | NoInfer<E>,
  Sender | Transport.Transport | NoInfer<R>
> = replacing(
  (places) => places.toReversed(),
  ({ call, content, fields }, { from }) => {
    // The one place that says what a cancellation is: a wait knows it by `isCancellation`.
    const nothing = empty(from);
    return { call: nothing, replaces: [contentWith(call, fields), content, contentOf(nothing)] };
  },
  (place, pending) => withBlobs(place) ?? withDelegation(place, pending),
);
