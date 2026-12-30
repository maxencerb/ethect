/**
 * The `Sender` of an account that signs here: the fees, the gas and the nonce from the node,
 * the signature here, then `eth_sendRawTransaction`. `Signer.make`, `Signer.fromSign` and
 * `Signer.privateKey` provide it with the `Signer` of `signs.ts`, from the same signatures:
 * they differ in how the account signs and whether its signatures are recovered, and in
 * nothing else.
 *
 * A transaction in which the account delegates (EIP-7702) takes two nonces, its own and that of
 * the authorization. The nonce is taken first, since the authorization is signed for it, and the
 * gas is measured with an authorization nobody signed: an account signs nothing for calls that
 * would revert, and no node holds an authorization of a transaction that did not go out.
 *
 * ```text
 * nonce n → the gas, on an account that runs the code → the authorization signed for n + 1
 *         → the transaction signed → sent
 * ```
 */
import { Effect } from "effect";
import type * as Call from "../../call/Call.ts";
import * as Encode from "../../crypto/transaction/encode.ts";
import { required } from "../../internal/capability.ts";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import { contentOf, empty } from "../../internal/content.ts";
import { ofEach, set } from "../../internal/fields.ts";
import { leaves, Limit, type Listener, own } from "../../internal/limit.ts";
import * as Lookout from "../../internal/lookout.ts";
import { Marking } from "../../internal/mark.ts";
import * as Now from "../../internal/now.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { TxPartial, TxUnsupported } from "../../tx/errors.ts";
import { toCode } from "../../delegation/code.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { Both, Capabilities, Sender, Three } from "../service.ts";
import { Empties, type Room } from "../../internal/empties.ts";
import { withoutSync } from "../../internal/synced.ts";
import { onChain } from "../onChain.ts";
import * as Refusals from "../refusals.ts";
import { explained } from "../unsent.ts";
import type { Unsigned } from "./account.ts";
import { carrying, ownOf, unsigned } from "./authorizations.ts";
import { toTheNode } from "./broadcast.ts";
import * as Counter from "./counter.ts";
import { deliver } from "./deliver.ts";
import { assemble, feesOf, possible, type Prepared, sendable } from "./drafts.ts";
import * as Fees from "./fees.ts";
import * as Gas from "./gas.ts";
import * as Look from "./look.ts";
import { Filler, isElsewhere, isOurs, type LocalOptions, Nonces } from "./nonces.ts";
import { guarded } from "./strategy.ts";
import {
  type Authorizations as Authorizes,
  authorizer,
  failed,
  hashed,
  holds,
  type Signatures,
  signer,
} from "./signs.ts";

/**
 * The account as its calls find it, when it delegates in the transaction that carries them.
 *
 * - `nonce`: an authorization of the account itself is good at one nonce only, and transactions
 *   of the account may still be on their way.
 * - `code`: what the account will run, for an authorization that is not signed yet. The node
 *   counts one nobody signed as any other, and applies none of it. It applies one that is signed,
 *   and counts the code when the account has none: a revoke may be on its way.
 */
interface Standing {
  readonly nonce: number;
  readonly code?: Hex.Hex;
}

/** Where something is sent: `Counter.at`, or one that may send nothing, which is `undefined`. */
type Place<N extends undefined> = <A extends Counter.Sent, E, R>(
  counter: Counter.Counter,
  nonce: number,
  sending: Counter.Sending<A, E, R>,
  count: number,
) => Effect.Effect<A | N, E, R>;

/** What a send asks. */
type Submit = Parameters<Sender["Service"]["submit"]>[0];

/** What a program does with a signed transaction before it leaves. */
type OnSigned = Parameters<Sender["Service"]["replace"]>[0]["onSigned"];
/** A transaction that was signed, as a pending names it. */
interface Out {
  readonly hash: Hash.Hash;
  readonly nonce: number;
  readonly content: Hash.Hash;
}

/** The same, and why nobody says that it is there, when nobody does. */
interface Gone extends Out {
  readonly doubt: TxPartial["cause"] | undefined;
}

/** What a local signer can do: sign without asking anyone, one transaction per call. */
const capabilities: Capabilities = { atomic: "unsupported", unattended: true, all: {} };

/**
 * What a transaction went out with, as the fields that would send it again:
 * the nonce it took, its gas, its fees, its authorizations, the names of its blobs, and the
 * access list or the type that were set. A field it does not have is left out, and so are the
 * blobs themselves: a pending is stored, and a blob is 262 kB of hex.
 */
const sentWith = (transaction: Prepared, nonce: number): Tx.Fields =>
  set({ ...transaction, nonce });

/** Whether the fields leave something to ask of the node: the gas, or the fees. */
const isOpen = ({ gas, gasPrice, maxFeePerGas, maxPriorityFeePerGas }: Tx.Fields) =>
  gas === undefined ||
  (gasPrice === undefined && (maxFeePerGas === undefined || maxPriorityFeePerGas === undefined));

/**
 * The `Sender` of an account that signs with `signatures`, and hands out its nonces with
 * `options.nonces`.
 */
export const sender = (
  signatures: Signatures,
  { nonces = Nonces.serial }: LocalOptions = {},
): Sender["Service"] => {
  const { address } = signatures;
  const held = holds(address);

  /** A signed transaction: its bytes, and the hash they are known by. */
  const sign = Effect.fnUntraced(function* ({
    sidecar,
    ...transaction
  }: Unsigned & Pick<Tx.Fields, "sidecar">) {
    const digest = yield* hashed(Encode.digest(transaction));
    const signature = yield* signatures.transaction(transaction, digest);
    const bytes = yield* hashed(Encode.encode(transaction, signature));
    // blobs go out beside the transaction, and are not in its hash
    const raw = sidecar === undefined ? Hex.fromBytes(bytes) : yield* hashed(sidecar.attach(bytes));
    // hashed as the bytes they are, rather than read back from their hex
    return { raw, hash: Hash.keccak256(bytes) };
  });

  /**
   * Every transaction with all but its nonce: what `fields` set, and the
   * node's suggestion for the rest. Together they are under the `maxFee`.
   */
  const prepare = Effect.fnUntraced(function* <
    E extends { readonly _tag: string },
    R,
    E2 = never,
    R2 = never,
  >(
    chainId: number,
    calls: ReadonlyArray<Call.Encoded>,
    fields: ReadonlyArray<Tx.Fields>,
    { maxGasPrice, maxFee }: Tx.Maxima,
    measure: (blockGas: Fees.Market["blockGas"]) => Effect.Effect<ReadonlyArray<bigint>, E, R>,
    /** What else is asked in the same round. */
    besides: Effect.Effect<void, E2, R2> = Effect.void as Effect.Effect<void, E2, R2>,
  ) {
    const market = yield* Fees.market;
    const mark = yield* Marking;
    const asked = yield* Effect.all(
      {
        own: Effect.mapError(
          Effect.all(
            {
              fees: Effect.forEach(fields, (fields) => feesOf(fields, market, maxGasPrice, mark)),
              gas: measure(market.blockGas),
            },
            { concurrency: "unbounded" },
          ),
          explained,
        ),
        besides,
      },
      { concurrency: "unbounded" },
    );
    const { fees, gas } = asked.own;
    const drafts = assemble(chainId, calls, fields, fees, gas);
    return yield* Effect.mapError(
      Fees.fitted(drafts, fields, market.base, maxFee, mark),
      explained,
    );
  });

  /**
   * Signs a transaction at a nonce and hands it to the network. It is kept, to be sent again if
   * the node forgets it, or never got it: beside a later send, or by a wait on this transport. It
   * takes `count` nonces. The program has it in `onSigned` first: until that ends well, nothing left.
   * `goes` names it for a time limit, which hears of it just before it leaves.
   */
  const sendAs =
    <N extends undefined>(place: Place<N>, onSigned?: OnSigned) =>
    (transaction: Prepared, count = 1, goes?: (out: Out) => Tx.Pending) =>
      Effect.fnUntraced(function* (nonce: number) {
        const counter = yield* Counter.of(address, transaction.chainId);
        const shown = yield* toTheNode;
        const content = contentOf(transaction);
        // cut by a time limit of `Tx`, it is given all the same
        const limit = goes === undefined ? undefined : yield* Limit;
        /**
         * What is kept of it. In doubt, the next look sends it again if the node has not got it.
         */
        const kept = (hash: Hash.Hash, raw: Hex.Hex, isTaken: boolean, now: number) =>
          shown
            ? { content, hash, raw, at: isTaken ? now : Number.NEGATIVE_INFINITY }
            : { content, hash, raw: undefined, isTaken };
        yield* Lookout.leave({
          account: address,
          chainId: transaction.chainId,
          look: Look.ofWaits(counter),
          word: (asked, now) => Counter.word(counter, asked, now),
          at: (nonce) => Counter.hashesAt(counter, nonce),
          quiet: Look.quiet(counter),
          over: (over) => Counter.over(counter, over),
        });
        const sent = yield* place(
          counter,
          nonce,
          Effect.fnUntraced(function* (left) {
            const { hash: signed, raw } = yield* sign({ ...transaction, nonce });
            if (onSigned !== undefined) {
              const { chainId } = transaction;
              yield* onSigned({ raw, hash: signed, nonce, from: address, chainId });
            }
            const leaving = limit && goes!({ hash: signed, nonce, content });
            if (limit?.keeps) yield* limit.keeps(leaving!);
            // The limit is asked last: saving the bytes may outlast it, and then they do not leave.
            // Both hear of it at once: what one of them does not know of never left.
            if (limit?.leaves(leaving!) === false) return yield* Effect.interrupt;
            left(kept(signed, raw, false, 0), limit !== undefined);
            const { hash, doubt } = yield* deliver({ hash: signed, raw, from: address, nonce });
            const now = yield* Now.now;
            return { ...kept(hash, raw, doubt === undefined, now), hash, content, doubt };
          }),
          count,
        );
        if (sent === undefined) return sent;
        const { hash, doubt } = sent;
        if (doubt !== undefined) Counter.doubt(counter);
        return { hash, nonce, content, doubt };
      });
  /**
   * An empty transaction of the account to itself: what takes a nonce nothing else will. Its gas is
   * measured. It is not 21,000 on every chain: Arbitrum adds the price of the bytes on Ethereum.
   * It is paid under the maxima of the send that finds the hole, which `most` gives: it has what the
   * transactions of that send leave.
   */
  const filling = Effect.fnUntraced(function* (
    chainId: number,
    nonce: number,
    most: { readonly maxGasPrice?: bigint | undefined; readonly room: Room },
  ) {
    const market = yield* Fees.market;
    const nothing = empty(address);
    const { fees, gas } = yield* Effect.all(
      {
        fees: feesOf({}, market, most.maxGasPrice),
        gas: Gas.alone(address, nothing, {}, market.blockGas),
      },
      { concurrency: "unbounded" },
    );
    const drafts = [{ ...nothing, ...fees, chainId, gas: gas.limit }];
    const [transaction] = yield* Fees.fitted(drafts, [{}], market.base, most.room.left());
    // another one may have taken it meanwhile: this one is not sent, and the nonce stays free
    if (!most.room.take(Fees.mostOf(transaction!))) return undefined;
    return yield* withoutSync(sendAs<undefined>(Counter.inHole)(transaction!)(nonce));
  });

  /**
   * One transaction: at the next nonce of the account, or at the one its fields set, which does
   * not go through `nonces`. Once it is accepted, the counter is past it either way. `count` is
   * how many nonces it takes: its own, and one for each authorization of the account it carries.
   * A strategy of the program is held to one transaction: `strategy.ts`.
   */
  const one = <E, R>(
    chainId: number,
    nonce: number | undefined,
    count: number,
    send: (nonce: number) => Effect.Effect<Gone, E, R>,
    most: Parameters<typeof filling>[2],
  ) => {
    if (nonce !== undefined) return send(nonce);
    // a strategy may send from a fiber of its own, that has nothing of this one
    const heard = (nonce: number, limit: Listener | undefined) =>
      Effect.provideService(send(nonce), Limit, limit);
    return Effect.flatMap(Limit, (limit) =>
      isOurs(nonces)
        ? nonces.use(address, chainId, count, (nonce) => heard(nonce, limit))
        : guarded(
            (once) => nonces.use(address, chainId, count, once),
            heard,
            limit,
            ({ hashes, nonces, contents }, doubt) => ({
              hash: hashes.at(-1)!,
              nonce: nonces!.at(-1)!,
              content: contents!.at(-1)!,
              doubt,
            }),
          ),
    ).pipe(Effect.provideService(Filler, (nonce) => filling(chainId, nonce, most)));
  };

  /**
   * The first part of `submit`: what is refused before anything is asked about the transactions. It
   * gives what goes out when nothing is.
   */
  const accept = Effect.fnUntraced(function* (request: Submit) {
    const { calls, atomic, from, chainId, capabilities: asked, delegate: wanted } = request;
    const { fields: given } = request;
    yield* held(from);
    if (atomic && calls.length > 1) {
      return yield* new TxUnsupported({
        reason: { _tag: "Atomic" },
        message:
          "A local signer sends one transaction per call: several calls cannot succeed or fail as one",
      });
    }
    const lacking = required(asked);
    if (lacking !== undefined) {
      return yield* new TxUnsupported({
        reason: { _tag: "Capability" },
        message: `A local signer has no capability "${lacking}"`,
      });
    }
    yield* onChain(chainId);
    const fields = yield* Effect.forEach(ofEach(calls, given), (each) => sendable(each, request));
    const seen = new Set<string>();
    const own = yield* Effect.forEach(fields, (fields) =>
      Effect.fromResult(ownOf(address, chainId, fields, seen)),
    );
    const [first = {}, ...others] = fields;
    // the fields of a transaction that went out hold the authorization it had: it is that one
    const carried = own[0]?.at(-1)?.address === wanted?.address;
    const delegate = carried ? undefined : wanted;
    // what the first one carries before the account signs that it delegates
    const drafts =
      delegate === undefined
        ? fields
        : [carrying(first, unsigned(delegate.address, chainId)), ...others];
    yield* possible(chainId, calls, drafts, request, Encode.encode);

    /** How many nonces each transaction takes. */
    const counts = own.map(
      ({ length }, index) => 1 + length + (index === 0 && delegate !== undefined ? 1 : 0),
    );
    return { fields, own, first, delegate, drafts, counts };
  });

  /**
   * The second part: what is asked of the node before the first signature. When the account delegates,
   * its transactions wait for their nonce to be measured, and `ready` does that.
   */
  const survey = Effect.fnUntraced(function* (
    { calls, from, chainId, ...maxima }: Submit,
    { fields, own, delegate, drafts, counts }: Effect.Success<ReturnType<typeof accept>>,
  ) {
    const counter = yield* Counter.of(address, chainId);
    const shown = yield* toTheNode;
    const chosen = fields.flatMap(({ nonce }) => nonce ?? []);
    // The signer picks a nonce, and something is asked of the node anyway: what the node has is
    // asked with it, and nothing is sent behind a gap. With nothing to ask, a send is one
    // request: it goes first, and the look is beside it, now and then.
    const looks =
      shown &&
      chosen.length < calls.length &&
      (fields.some(isOpen) || Counter.inDoubt(counter) || Look.isStuck(counter));
    // With a broadcast of the program, the node may never see what is sent: no gap is looked for.
    // What another process sent is in its count all the same.
    const reads = !shown && chosen.length < calls.length && fields.some(isOpen);
    const looking = looks
      ? Look.before(
          counter,
          fields.flatMap(({ nonce }, index) =>
            nonce === undefined
              ? []
              : Array.from({ length: counts[index]! }, (_, after) => nonce + after),
          ),
          isElsewhere(nonces),
        ).pipe(Effect.mapError(explained))
      : reads
        ? Effect.asVoid(Effect.mapError(Counter.read(counter), explained))
        : Effect.void;
    // A nonce that was set may leave a gap below it, which only the node can say.
    const ahead = chosen.some((nonce) => nonce > counter.next);

    /**
     * Every transaction, sent by an account that stands as is said. A node that measures the
     * gas refuses for the account first: it cannot pay. What an empty transaction took of the
     * maximum already is not there any more.
     */
    const ready = <E = never, R = never>(
      standing: Standing | undefined,
      besides?: Effect.Effect<void, E, R>,
      { maxGasPrice, maxFee }: Tx.Maxima = maxima,
    ) =>
      prepare(
        chainId,
        calls,
        drafts,
        {
          ...(maxGasPrice !== undefined && { maxGasPrice }),
          ...(maxFee !== undefined && { maxFee }),
        },
        (blockGas) => Gas.of(from, calls, drafts, blockGas, standing && { [from]: standing }),
        besides,
      );
    // with an authorization of the account, the nonce of the first transaction is known
    const signs = own.findIndex((own) => own.length > 0);
    const at = fields[signs]?.nonce;
    // the calls before it run the code the account has now
    const prepared: ReadonlyArray<Prepared> =
      delegate === undefined
        ? yield* ready(
            at === undefined ? at : { nonce: at - signs, ...(signs === 0 && { code: "0x" }) },
            looking,
          )
        : yield* Effect.as(looking, []);
    return { counter, shown, ahead, ready, prepared };
  });

  /** The third part: each transaction, signed and sent, and the pending of what went out. */
  const dispatch = Effect.fnUntraced(function* (
    { calls, from, chainId, maxGasPrice, maxFee, onSigned }: Submit,
    { fields, own, first, delegate, counts }: Effect.Success<ReturnType<typeof accept>>,
    { counter, shown, ahead, ready, ...before }: Effect.Success<ReturnType<typeof survey>>,
  ) {
    let { prepared } = before;
    const empties = (yield* Empties) ?? { taken: 0n, isOver: false };
    /** Whether the one that goes now was refused: it takes nothing, nor do those after it. */
    let isRefused = false;
    /**
     * What the empty transactions of this send may take: what its own leave. Those that are out, and
     * the one that is on its way, count at the most that they take.
     */
    const room: Room = {
      left: () =>
        maxFee === undefined
          ? undefined
          : empties.isOver
            ? 0n
            : maxFee -
              empties.taken -
              Fees.mostOfAll(isRefused ? prepared.slice(0, out.length) : prepared),
      take: (fee) => {
        const left = room.left();
        if (left !== undefined && fee > left) return false;
        empties.taken += fee;
        return true;
      },
    };
    /**
     * The first transaction, in which the account delegates: prepared once its nonce is known.
     */
    const delegating = (delegate: NonNullable<Submit["delegate"]>) =>
      Effect.fnUntraced(function* (nonce: number) {
        const measured = yield* ready({ nonce, code: toCode(delegate.address) }, undefined, {
          ...(maxGasPrice !== undefined && { maxGasPrice }),
          ...(maxFee !== undefined && { maxFee: maxFee - empties.taken }),
        });
        const authorization = yield* delegate.authorize(nonce + 1 + (own[0]?.length ?? 0));
        const { authorizationList } = carrying(first, authorization);
        prepared = measured.map((each, index) =>
          index === 0 ? { ...each, authorizationList } : each,
        );
        return yield* sendNext(prepared[0]!, counts[0])(nonce);
      });

    const out: Array<Out> = [];
    const send = sendAs<never>(Counter.at, onSigned && ((signed) => onSigned(signed, out.length)));
    const pendingOf = (all: ReadonlyArray<Out>): Tx.Transactions => ({
      _tag: "Transactions",
      hashes: all.map(({ hash }) => hash),
      nonces: all.map(({ nonce }) => nonce),
      // what each one went out with: enough to send another one in its place
      fields: all.map(({ nonce }, index) => sentWith(prepared[index]!, nonce)),
      contents: all.map(({ content }) => content),
      calls: calls.slice(0, all.length),
      from,
      chainId,
    });
    /** The next one, which a time limit knows of from the moment it leaves, until it is refused. */
    const sendNext = (transaction: Prepared, count?: number) =>
      Effect.fnUntraced(
        function* (nonce: number) {
          isRefused = false;
          return yield* send(transaction, count, (next) => pendingOf([...out, next]))(nonce);
        },
        Effect.tapError(() => {
          isRefused = true;
          return leaves(out.length === 0 ? "nothing" : pendingOf(out));
        }),
      );
    const stopped = (cause: TxPartial["cause"]) =>
      new TxPartial({ sent: pendingOf(out), failedAt: out.length, receipts: [], cause });
    for (const [index, { nonce: at }] of fields.entries()) {
      const delegates = index === 0 && delegate !== undefined;
      const count = counts[index]!;
      const sending = one(
        chainId,
        at,
        count,
        delegates ? delegating(delegate) : sendNext(prepared[index]!, count),
        { maxGasPrice, room },
      );
      // once the last one is mined, so are those before it
      const isLast = index === calls.length - 1;
      const { hash, nonce, content, doubt } = yield* (isLast ? sending : withoutSync(sending)).pipe(
        Effect.mapError(explained),
        Effect.mapError((error) =>
          index === 0 || error._tag === "EstimateReverted" ? error : stopped(error),
        ),
      );
      out.push({ hash, nonce, content });
      // two minutes with no answer: the next one would wait as long, behind this one
      if (doubt !== undefined && out.length < calls.length) return yield* stopped(doubt);
    }
    if (shown && (ahead || (yield* Look.isDue(counter)))) {
      yield* Effect.forkDetach(Look.beside(counter));
    }
    return pendingOf(out);
  });

  return {
    accounts: Effect.succeed([address]),
    capabilities: (asked) => Effect.as(held(asked), capabilities),
    signsHere: (asked) => Effect.as(held(asked), true),
    capsFees: (asked) => Effect.as(held(asked), true),
    delegates: (asked) => Effect.as(held(asked), true),
    submit: own(
      Effect.fnUntraced(function* (request) {
        const accepted = yield* accept(request);
        return yield* dispatch(request, accepted, yield* survey(request, accepted));
      }),
    ),
    replace: own(
      Effect.fnUntraced(function* ({ call, from, chainId, fields, replaces, onSigned }) {
        yield* held(from);
        yield* onChain(chainId);
        const set = yield* sendable(fields, { fields });
        const own = yield* Effect.fromResult(ownOf(address, chainId, set));
        const instead = sendAs<undefined>(
          (counter, nonce, sending, count) =>
            Counter.instead(counter, nonce, replaces, sending, count),
          onSigned,
        );
        const { nonce, gas } = fields;
        return yield* instead({ ...call, ...set, gas, chainId }, 1 + own.length, ({ hash }) => ({
          _tag: "Transactions",
          hashes: [hash],
          nonces: [nonce],
          from,
          chainId,
        }))(nonce).pipe(
          Effect.map((sent) => sent?.hash),
          // something is mined there: these bytes went nowhere
          Effect.catchIf(
            (error) => Refusals.of(error) === "nonceTooLow",
            () => Effect.undefined,
          ),
          Effect.mapError(explained),
        );
      }),
    ),
    status: (handle) =>
      Effect.fail(
        failed(
          { _tag: "UnknownBatch" },
          `A local signer gives transaction hashes and no handle: it knows none of the kind "${handle.kind}"`,
        ),
      ),
    signTransaction: Effect.fnUntraced(function* (asked, call, given, maxima = {}) {
      yield* held(asked);
      const fields = yield* sendable(given, { fields: given });
      const chainId = yield* transportChainId;
      const own = yield* Effect.fromResult(ownOf(address, chainId, fields));
      yield* possible(chainId, [call], [fields], maxima, Encode.encode);
      const under =
        own.length > 0 && fields.nonce !== undefined
          ? { [address]: { nonce: fields.nonce, code: "0x" } as const }
          : undefined;
      const prepared = yield* prepare(chainId, [call], [fields], maxima, (blockGas) =>
        Effect.map(Gas.alone(address, call, fields, blockGas, under), ({ limit }) => [limit]),
      );
      const transaction = prepared[0]!;
      // The nonce the next send would take. It is not taken: nothing is sent.
      const nonce =
        transaction.nonce ?? (yield* Effect.flatMap(Counter.of(address, chainId), Counter.peek));
      const signed = yield* sign({ ...transaction, nonce });
      return { ...signed, nonce, from: address, chainId };
    }),
  };
};

/** Both services of an account that signs with `signatures`: it signs, and it sends. */
export const local = (signatures: Signatures, options?: LocalOptions): Both => ({
  signer: signer(signatures),
  sender: sender(signatures, options),
});

/** The three services of an account that signs authorizations too. */
export const authorizing = (
  signatures: Signatures & Authorizes,
  options?: LocalOptions,
): Three => ({ ...local(signatures, options), authorizer: authorizer(signatures) });
