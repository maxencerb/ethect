/**
 * Sending something in the place of what is not mined yet, at the same nonce: only one of the two
 * is ever mined.
 *
 * ```text
 * speedUp   what was sent last at each nonce, with more fees. The first transaction first
 * cancel    an empty transaction of the account to itself. The last transaction first: what is
 *           left when one is refused is the start of the list
 *
 * the pending has no `calls`, or the signer no `replace`   → TxUnsupported "replacement"
 * the fees, together, and none when they are all given
 *   eth_getBlockByNumber, eth_maxPriorityFeePerGas         replace/raise.ts
 * several transactions
 *   eth_getTransactionCount(account, "latest")             the nonces that are used are left alone
 * then, for each nonce
 *   Sender.replace        eth_sendRawTransaction           its hash, or nothing: the nonce is used
 *     refused after others went out                        → TxPartial
 * ```
 *
 * The pending stands for its calls all along. `hashes` and `contents` are of the calls, `calls`
 * and `fields` of what was sent last, and `others` has the hash of all the rest: `Tx.wait` finds
 * which one was mined, and says what became of the calls.
 */
import { Effect } from "effect";
import type * as Call from "../call/Call.ts";
import { ask } from "../internal/ask.ts";
import { contentOf, empty } from "../internal/content.ts";
import type * as Hash from "../primitives/Hash.ts";
import { getTransactionCount } from "../rpc/namespaces/eth/state.ts";
import type { SignerError, SignerRejected } from "../signer/errors.ts";
import * as Market from "../signer/local/fees.ts";
import { Sender } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import { TxPartial, TxUnsupported } from "./errors.ts";
import { raise } from "./replace/raise.ts";
import type { Fields, Pending, ReplaceOptions, Transactions } from "./Tx.ts";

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

const unsupported = () =>
  new TxUnsupported({
    reason: "replacement",
    message:
      "Only a signer that signs in this program can send another transaction in place of this one. Speed it up or cancel it in the wallet: Tx.wait follows it",
  });

/** What was sent at each nonce. None when the pending does not say it all: a wallet's says a hash. */
const placesOf = ({ hashes, nonces, fields, calls, contents }: Transactions) => {
  const places = hashes.flatMap((_, index): ReadonlyArray<Placed> => {
    const call = calls?.[index];
    const { gas, nonce = nonces?.[index], ...others } = fields?.[index] ?? {};
    if (call === undefined || gas === undefined || nonce === undefined) return [];
    const content = contents?.[index] ?? contentOf(call);
    return [{ index, call, content, fields: { ...others, nonce, gas } }];
  });
  return places.length === hashes.length ? places : undefined;
};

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
  const makesIt = contentOf(call) === content;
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

/** Sends `insteadOf` each transaction something else at its nonce, in the order given. */
const replacing = (
  ordered: (places: ReadonlyArray<Placed>) => ReadonlyArray<Placed>,
  insteadOf: (place: Placed, pending: Transactions) => Omit<Instead, "fields">,
): typeof speedUp =>
  Effect.fnUntraced(function* (pending, options = {}) {
    const signer = yield* Sender;
    const places = pending._tag === "Transactions" ? placesOf(pending) : undefined;
    if (pending._tag === "Handle" || places === undefined || signer.replace === undefined) {
      return yield* unsupported();
    }
    const { from, chainId } = pending;
    const market = yield* Market.market;
    // Of a list, what is mined is left alone: nothing is signed for it, nor is its raise in the way.
    const used = places.length > 1 ? ask(getTransactionCount(from, "latest")) : Effect.succeed(0);
    const raises = Effect.forEach(places, ({ fields }) =>
      Effect.result(raise(fields, options, market)),
    );
    const [count, raised] = yield* Effect.all([used, raises], { concurrency: "unbounded" });
    const left = ordered(places).filter(({ fields }) => fields.nonce >= count);
    // every raise is known before anything is sent
    const instead = yield* Effect.forEach(left, (place) =>
      Effect.map(Effect.fromResult(raised[place.index]!), (fees): readonly [Placed, Instead] => {
        const { nonce, gas } = place.fields;
        const { call, replaces } = insteadOf(place, pending);
        const isSame = call === place.call;
        const { accessList, type } = place.fields;
        const kept = {
          ...(isSame && accessList !== undefined && { accessList }),
          ...(isSame && type !== undefined && { type }),
        };
        return [place, { call, replaces, fields: { nonce, gas, ...fees, ...kept } }];
      }),
    );
    let sent: Transactions = pending;
    for (const [place, { call, fields, replaces }] of instead) {
      const hash = yield* signer.replace({ call, from, chainId, fields, replaces }).pipe(
        Effect.mapError((cause) =>
          sent === pending
            ? cause
            : // every call went out before: whoever sends the calls from `failedAt` on sends none
              new TxPartial({ sent, receipts: [], failedAt: places.length, cause }),
        ),
      );
      if (hash !== undefined) sent = after(sent, places, place, { call, fields, replaces }, hash);
    }
    return sent;
  });

/**
 * Sends what waits to be mined again, with more fees, at the same nonce: one of the two is mined.
 * What is mined already is left alone.
 *
 * Each fee is an eighth higher, or what the node suggests now if that is more. After a
 * {@link cancel}, it is the cancellation that is sped up.
 */
export const speedUp: (
  pending: Pending,
  options?: ReplaceOptions,
) => Effect.Effect<
  Transactions,
  SignerRejected | TxUnsupported | TxPartial | SignerError | Transport.Error,
  Sender | Transport.Transport
> = replacing(
  (places) => places,
  ({ call }) => ({ call, replaces: [contentOf(call)] }),
);

/**
 * Sends an empty transaction in the place of what waits to be mined. It is a race: `Tx.wait` of
 * the pending it gives says which one was mined. It gives the receipts of the calls, or fails with
 * `Tx.Dropped`, reason `"cancelled"`.
 */
export const cancel: (
  pending: Pending,
  options?: ReplaceOptions,
) => Effect.Effect<
  Transactions,
  SignerRejected | TxUnsupported | TxPartial | SignerError | Transport.Error,
  Sender | Transport.Transport
> = replacing(
  (places) => places.toReversed(),
  ({ call, content }, { from }) => {
    // The one place that says what a cancellation is: a wait knows it by `isCancellation`.
    const nothing = empty(from);
    return { call: nothing, replaces: [contentOf(call), content, contentOf(nothing)] };
  },
);
