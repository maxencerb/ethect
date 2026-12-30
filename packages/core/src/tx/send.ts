/**
 * All of it, as a loop over the other three:
 *
 * ```text
 * steps = Tx.plan(calls, options), which looks at the first call: is its contract there
 * for each step
 *   pending  = Tx.submit(step, options), which looks at the first call of the later steps
 *   receipts = Tx.wait(pending, { confirmations, calls: step.calls })
 *              without its check of the chain: the step was submitted on this transport
 *              nobody answers → TxLost Unanswered, with the pending. With steps after it, TxPartial:
 *              who waits for that pending would take it for the whole list. A handle is in no
 *              TxPartial: with steps after it, its TxLost has `failedAt`
 *   a failure that says nothing was sent, after other steps were mined → TxPartial
 * with a `timeout`, all of it within that: limited.ts
 *
 * Two rules on top. Under batch "auto", a step of several calls that cannot go together
 * (TxUnsupported Atomic, UpgradeRejected or Gas) becomes a step for each of its calls, from
 * the same account and on the same chain, and the loop goes on with those. Nothing is planned again:
 * a step before it may have gone out. Any other refusal ends the send: nothing of the step went out.
 * And a nonce, blobs or authorizations given once, for calls that take several transactions, are
 * refused (TxUnsupported) before the first of them.
 * ```
 */
import { Effect } from "effect";
import * as Call from "../call/Call.ts";
import { about } from "../contract/internal/error.ts";
import { type Input, isCalls } from "../internal/calls.ts";
import { Empties, type Taken } from "../internal/empties.ts";
import { shared, miscounted } from "../internal/fields.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import { SignerError } from "../signer/errors.ts";
import { ether, paidOf } from "../signer/local/fees.ts";
import { sender } from "../signer/local/sender.ts";
import { Sender } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import { looked } from "./contract.ts";
import {
  changed,
  type TxDropped,
  TxLost,
  TxPartial,
  type TxReverted,
  type TxUnsupported,
} from "./errors.ts";
import { lone } from "../internal/beside.ts";
import { isOurs, leaves } from "../internal/limit.ts";
import { merge } from "../internal/merge.ts";
import { Synced } from "../internal/synced.ts";
import { limited, timedOut } from "./limited.ts";
import { Delegating, Options } from "./options.ts";
import { plan } from "./plan.ts";
import { checked, raised } from "./onSigned.ts";
import { submitting } from "./submit.ts";
import { heldFor } from "./sync.ts";
import type {
  Failure,
  Fails,
  Fields,
  OnSigned,
  Pending,
  Reverts,
  Sendable,
  SendOptions,
  Step,
} from "./Tx.ts";
import { settled } from "./wait.ts";
import { checkedDepth } from "./wait/depth.ts";

/** The options of a send, whatever its `onSigned` fails with and needs. */
type Asked = SendOptions & OnSigned<unknown, any>;

/** What sending needs: a signer that sends, a node to follow what was sent. */
type Needs = Sender | Transport.Transport;

/** Where the first call of a step is among those sent, and how many are sent. */
interface Place {
  readonly first: number;
  readonly of: number;
}

/** The transaction fields of the calls of one step: a list has one set per call sent. */
const fieldsOf = (
  fields: Fields | ReadonlyArray<Fields> | undefined,
  first: number,
  { calls }: Step<unknown, unknown>,
) => (Array.isArray(fields) ? fields.slice(first, first + calls.length) : fields);

/** What a signer with a key says of each transaction beside its hash: what takes its place needs it. */
const KNOWN = ["nonces", "fields", "contents", "calls"] as const;

/** What it said of all the transactions, one of each per hash. Nothing, when one of them has none. */
const known = (sent: ReadonlyArray<Pending>, count: number) =>
  Object.fromEntries(
    KNOWN.map((key) => [
      key,
      sent.flatMap((each): ReadonlyArray<unknown> =>
        each._tag === "Handle" ? [] : (each[key] ?? []),
      ),
    ]).filter(([, said]) => said?.length === count),
  );

/**
 * The failure of one signature, as a failure of the whole send: its call is counted from the
 * first call sent, and the receipts of the signatures before it come first. Three failures say
 * what became of what was sent. Any other says that nothing was, which is no longer true once a
 * signature before it went out: it is the cause of a `TxPartial`. A revert names the call at its
 * place in the `step`, also where a signer of your own made the failure. What is lost names the first
 * call after it that was never signed.
 */
const placed =
  (
    { calls, from, chainId }: Step<unknown, unknown>,
    { first, of }: Place,
    { receipts: before, sent }: Pick<At, "receipts" | "sent">,
  ) =>
  (error: Failure<unknown>): Failure<unknown> => {
    // by their tags: a signer of a second copy of this package has classes of its own
    if (error._tag === "TxReverted" || error._tag === "TxDropped" || error._tag === "TxLost") {
      const call = error._tag === "TxReverted" ? error.call : undefined;
      const failedAt = error._tag === "TxLost" ? first + (error.failedAt ?? calls.length) : of;
      const failure = changed<TxReverted | TxDropped | TxLost>(error, {
        receipts: [...before, ...error.receipts],
        ...(call !== undefined && { call: first + call }),
        ...(failedAt < of && { failedAt }),
      });
      return failure._tag === "TxReverted"
        ? about(lone(failure, of === 1), calls[call ?? -1])
        : failure;
    }
    if (first === 0) return error;
    // a signer that sends several in a row may have stopped among them
    const [own, cause] = error._tag === "TxPartial" ? [error, error.cause] : [undefined, error];
    const mined = before.map(({ transactionHash }) => transactionHash);
    const hashes = [...mined, ...(own?.sent.hashes ?? [])];
    return new TxPartial({
      sent: {
        _tag: "Transactions",
        hashes,
        ...known(own ? [...sent, own.sent] : sent, hashes.length),
        from,
        chainId,
      },
      receipts: [...before, ...(own?.receipts ?? [])],
      failedAt: first + (own?.failedAt ?? 0),
      cause,
    });
  };

/**
 * What was paid for a signature that is in a block. Of an operation the entry point says it, in the
 * event that has its hash: the receipt is that of the bundle, which others may share. Whoever writes
 * another event with that hash can only make it more.
 */
const paidFor = (pending: Pending, receipts: ReadonlyArray<Receipt.Receipt>): bigint => {
  const fields = pending._tag === "Handle" ? undefined : pending.fields;
  if (pending._tag === "Handle") {
    const said = receipts
      .flatMap(({ logs }) => logs)
      .filter(({ topics, data }) => topics[1] === pending.id && data.length === 258)
      // the nonce, whether it succeeded, what it cost, and its gas
      .map(({ data }) => BigInt(`0x${data.slice(130, 194)}`));
    if (said.length > 0) return said.reduce((most, cost) => (cost > most ? cost : most));
  }
  return receipts.reduce((sum, receipt, index) => sum + paidOf(receipt, fields?.[index]), 0n);
};

/** The `FeeTooHigh` of what is left, as that of the whole send: with what was paid before it. */
const altogether = (error: Failure<unknown>, paid: bigint, maxFee: bigint | undefined) => {
  if (paid === 0n || maxFee === undefined) return error;
  if (error._tag !== "SignerError" || error.reason._tag !== "FeeTooHigh") return error;
  const fee = error.reason.fee + paid;
  return new SignerError({
    reason: { _tag: "FeeTooHigh", fee, maxFee },
    message: `The fees take ${ether(fee)} or more, ${ether(paid)} of it for what was sent already, and \`maxFee\` is ${ether(maxFee)}: nothing more was signed. Send what is left later, or raise it`,
  });
};

/** Has the wait of a send take the receipts that came as it was submitted. */
const handing = <A, E, R>(sending: Effect.Effect<A, E, R>, { sync }: SendOptions) =>
  Effect.suspend(() => {
    const first = sync === undefined ? undefined : heldFor(sync);
    return Effect.provideService(sending, Synced, { receipts: new Map(), first });
  });

/** One signature, and its receipts. What it paid is added to `paid`, which the next one has less. */
const sign = Effect.fnUntraced(function* (
  { confirmations, fields: set, onSigned, maxFee, ...options }: Asked,
  step: Step<unknown, unknown>,
  { first, of }: Place,
  at: At,
): Effect.fn.Return<ReadonlyArray<Receipt.Receipt>, Failure<unknown>, Needs> {
  // an empty one of the signature before that came later would take what this one has
  at.empties.isOver = true;
  at.paid += at.empties.taken;
  const empties: Taken = { taken: 0n, isOver: false };
  at.empties = empties;
  const fields = fieldsOf(set, first, step);
  const submitted = submitting(step, {
    ...options,
    ...(fields && { fields }),
    ...(maxFee !== undefined && { maxFee: maxFee - at.paid }),
    ...(onSigned && {
      onSigned: (signed, { call, kind }) => onSigned(signed, { call: first + call, kind }),
    }),
  }).pipe(
    Effect.provideService(Empties, empties),
    Effect.mapError((error) => altogether(error as Failure<unknown>, at.paid, maxFee)),
  ) as Effect.Effect<Pending, Failure<unknown>, Needs>;
  // the account delegates once: in the first transaction
  const pending = yield* first === 0
    ? submitted
    : Effect.provideService(submitted, Delegating, undefined);
  const depth = confirmations === undefined ? {} : { confirmations };
  // on the transport it was just submitted on: the chain is not compared again
  const receipts = yield* settled(pending, { calls: step.calls }, depth).pipe(
    // it was sent, and nobody answers any more: not a failure that says nothing was
    Effect.mapError((error) => {
      const { _tag } = error;
      if (_tag !== "RpcError" && _tag !== "TransportError" && _tag !== "SignerError") return error;
      const failedAt = step.calls.length;
      return first + failedAt < of && pending._tag === "Transactions"
        ? new TxPartial({ sent: pending, receipts: [], failedAt, cause: error })
        : new TxLost({ reason: { _tag: "Unanswered" }, pending, receipts: [], cause: error });
    }),
  );
  if (maxFee !== undefined) at.paid += paidFor(pending, receipts);
  at.sent.push(pending);
  return receipts;
}, handing);

/** The reasons that mean "not together": each call may still go alone. */
const APART: ReadonlySet<TxUnsupported["reason"]["_tag"]> = new Set([
  "Atomic",
  "UpgradeRejected",
  "Gas",
]);

/**
 * Each call of a step as a step of its own. The contract of the first was looked at for the step:
 * it is not asked for again. Those of the others are, when their turn comes.
 */
const oneByOne = (step: Step<unknown, unknown>): ReadonlyArray<Step<unknown, unknown>> => {
  const each = step.calls.map((call) => ({ ...step, calls: [call], atomic: true }));
  if (each[0] !== undefined) looked(each[0]);
  return each;
};

/** How far a send is: the step it is at, and what the steps before it gave. */
interface At {
  step: Step<unknown, unknown> | undefined;
  first: number;
  /** What was paid in fees for them, counted under a `maxFee` alone. */
  paid: bigint;
  /** What the empty transactions of the signature that goes now took. */
  empties: Taken;
  readonly receipts: Array<Receipt.Receipt>;
  /** What the signer answered for them. */
  readonly sent: Array<Pending>;
}

/** Each step in turn: one is signed once the one before it is in a block. */
const run = Effect.fnUntraced(function* (options: Asked, input: Input, at: At) {
  const signer = yield* Sender;
  const from = yield* checked(signer, options, sender(signer, options.from), "sent");
  const { receipts } = at;
  const of = isCalls(input) ? input.length : 1;
  const miscounts = miscounted(options.fields, of);
  if (miscounts !== undefined) return yield* miscounts;
  let steps: ReadonlyArray<Step<unknown, unknown>> = yield* plan(
    input,
    from === undefined ? options : { ...options, from },
  );
  const several = shared(options.fields, steps.length);
  if (several !== undefined) return yield* several;
  // An argument that is no value of its type is found before anything is signed.
  if (steps.length > 1) {
    yield* Effect.forEach(steps, ({ calls }) => Effect.forEach(calls, Call.encode));
  }
  while (steps[0] !== undefined) {
    const [step, ...next] = steps;
    const { first } = at;
    at.step = step;
    // The one rule: calls that cannot go together go one by one.
    const splits = (options.batch ?? "auto") === "auto" && step.calls.length > 1;
    const signed = yield* sign(options, step, { first, of }, at).pipe(
      Effect.catchIf(
        (error) => splits && error._tag === "TxUnsupported" && APART.has(error.reason._tag),
        (error) => Effect.succeed(error as TxUnsupported),
      ),
      Effect.mapError(placed(step, { first, of }, at)),
    );
    // Of what is signed next, nothing left yet. One of a program may have sent what it refuses.
    const refused = "_tag" in signed;
    // At once with its receipts: a time that is over in between would say that nothing was sent.
    yield* Effect.uninterruptible(
      Effect.map(refused && !isOurs(signer) ? Effect.void : leaves("nothing"), () => {
        if (refused) return;
        receipts.push(...signed);
        at.first += step.calls.length;
      }),
    );
    if (refused) {
      yield* Effect.logDebug(
        `${step.calls.length} calls go one by one, and not as one: ${signed.message}`,
      );
      const each = oneByOne(step);
      // One set of fields that is of one transaction: refused above when there were other steps.
      const several = shared(options.fields, each.length, signed.message);
      if (several !== undefined) return yield* several;
      steps = [...each, ...next];
    } else {
      steps = next;
    }
  }
  return receipts;
});

/**
 * Sends calls and waits until they are in a block: `Tx.send({ to, value })`,
 * `Erc20(USDC).transfer(to, amount).pipe(Tx.send)`, or a list of them. One call gives its receipt, a
 * list gives a list.
 *
 * - A list may be several transactions: the first can be mined, and the second fail. A batch the
 *   wallet refuses becomes one prompt per call. `batch: "atomic"` is all or nothing.
 * - A key stops if the gas estimate finds a revert. With a wallet or `gas` set, check first with
 *   `Tx.simulate`.
 * - A key pays up to twice the base fee and the tip. It adds `Tx.GasMargin` to the gas it needs,
 *   a fifth by default. `fields` sets both. It sends one transaction at a time, unless `Signer.Nonces` says more.
 * - A key signs and sends once more after "nonce too low", once a block has another transaction at
 *   that nonce. It sends again, with the same bytes, what the node forgot.
 * - The node is asked whether the first call has a contract: once, or three times when it has none.
 *
 * It is `plan`, then `submit` and `wait` for each signature. Its options are its second argument, or
 * piped after it: `Tx.confirmations`, `Tx.batch`, `Tx.from`, `Tx.capabilities`, `Tx.fields`,
 * `Tx.maxFee`, `Tx.maxGasPrice`, `Tx.sync`, `Tx.timeout`. The argument wins. `onSigned` has each
 * signed transaction before it leaves, to save it: it is an argument alone.
 *
 * A transaction the node or the wallet refuses is a `Signer.Error`, and its `reason` says why:
 * `InsufficientFunds`, `FeeTooLow`, `RequestPending`, … It is never the `RpcError` reason of
 * the same name, whatever completion offers to `Effect.catchReason("RpcError", …)`.
 *
 * ```text
 * service   Sender (a signer), Transport
 * RPC       eth_chainId, once per transport
 *           eth_getCode of the first call, once per contract
 *   a key     eth_getBlockByNumber, eth_maxPriorityFeePerGas, eth_estimateGas,
 *             eth_getTransactionCount, eth_sendRawTransaction. Several calls: eth_simulateV1
 *             in place of the estimate. A field that is given is not asked for
 *   a wallet  eth_accounts, eth_chainId, eth_sendTransaction. Several calls:
 *             wallet_getCapabilities, wallet_sendCalls, wallet_getCallsStatus
 *   the wait  what Tx.wait asks: eth_getTransactionReceipt, then at each head until it is in a
 *             block. With `Tx.sync`, the last one of a key goes with eth_sendRawTransactionSync,
 *             and its receipt is in the answer. Then
 *             eth_getBlockByNumber: does the chain have their blocks?
 * ```
 */
export const send: <
  // One signature, so that the function is read whole where it is given as a value:
  // `call.pipe(Tx.send)`. One call gives one receipt, a list gives a list.
  const I extends Sendable | ReadonlyArray<Sendable>,
  // what `onSigned` fails with, and what it needs
  Unsaved = never,
  Requires = never,
>(
  calls: I,
  options?: SendOptions & OnSigned<Unsaved, Requires>,
) => Effect.Effect<
  I extends ReadonlyArray<unknown> ? ReadonlyArray<Receipt.Receipt> : Receipt.Receipt,
  Failure<Reverts<I>, Fails<I>> | NoInfer<Unsaved>,
  Sender | Transport.Transport | NoInfer<Requires>
> = Effect.fnUntraced(function* (
  input: Input,
  given?: Asked,
): Effect.fn.Return<any, unknown, Needs> {
  const options: Asked = merge(yield* Options, given);
  yield* checkedDepth(options.confirmations);
  const at: At = {
    step: undefined,
    first: 0,
    paid: 0n,
    empties: { taken: 0n, isOver: false },
    receipts: [],
    sent: [],
  };
  const sending = limited(run(options, input, at), options.timeout, (reached) => {
    const { step, first, receipts } = at;
    const of = isCalls(input) ? input.length : 1;
    // the last one was mined as the time was over
    if (step !== undefined && first >= of) return Effect.succeed(receipts);
    const before = step !== undefined && first + step.calls.length < of;
    const failure = timedOut(reached, step, { after: first > 0, before });
    return Effect.fail(step ? placed(step, { first, of }, at)(failure) : failure);
  });
  const receipts = yield* raised(sending);
  return isCalls(input) ? receipts : receipts[0];
  // what it gives and fails with is said by the signature
}) as never;
