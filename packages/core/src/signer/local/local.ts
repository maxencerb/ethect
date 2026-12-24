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
import { Clock, Effect } from "effect";
import type * as Call from "../../call/Call.ts";
import * as Encode from "../../crypto/transaction/encode.ts";
import { required } from "../../internal/capability.ts";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import { contentOf, empty } from "../../internal/content.ts";
import { blobbed, ofEach, set, uncreatable } from "../../internal/fields.ts";
import * as Lookout from "../../internal/lookout.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { sendRawTransaction } from "../../rpc/namespaces/eth/sending.ts";
import { TxPartial, TxUnsupported } from "../../tx/errors.ts";
import { toCode } from "../../delegation/code.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { Both, Capabilities, Sender, Three } from "../service.ts";
import { onChain } from "../onChain.ts";
import * as Refusals from "../refusals.ts";
import { explained } from "../unsent.ts";
import type { Unsigned } from "./account.ts";
import { carrying, ownOf, unsigned } from "./authorizations.ts";
import { Broadcast } from "./broadcast.ts";
import * as Counter from "./counter.ts";
import { deliver } from "./deliver.ts";
import * as Fees from "./fees.ts";
import * as Gas from "./gas.ts";
import * as Look from "./look.ts";
import { Filler, isElsewhere, type LocalOptions, Nonces } from "./nonces.ts";
import {
  type Authorizations as Authorizes,
  authorizer,
  failed,
  hashed,
  holds,
  type Signatures,
  signer,
} from "./signs.ts";

/** A transaction with every field decided but its nonce, which is taken last. */
type Prepared = Omit<Unsigned, "nonce"> & Pick<Tx.Fields, "nonce" | "sidecar">;

/**
 * The account as its calls find it, when it delegates in the transaction that carries them.
 *
 * - `nonce`: an authorization of the account itself is good at one nonce only, and transactions
 *   of the account may still be on their way.
 * - `code`: what the account will run, for an authorization that is not signed yet. The node
 *   counts one nobody signed as any other, and applies none of it.
 */
interface Standing {
  readonly nonce: number;
  readonly code?: Hex.Hex;
}

/** Where something is sent: `Counter.at`, or one that may send nothing, which is `undefined`. */
type Place<N extends undefined> = <A extends Counter.Kept, E, R>(
  counter: Counter.Counter,
  nonce: number,
  sending: Counter.Sending<A, E, R>,
  count: number,
) => Effect.Effect<A | N, E, R>;

/** What a local signer can do: sign without asking anyone, one transaction per call. */
const capabilities: Capabilities = { atomic: "unsupported", unattended: true, all: {} };

const unsendable = (message: string) => new TxUnsupported({ reason: "signing", message });

/**
 * The fields a transaction is sent with, unless they are of one that is not sent from here. Only
 * what `Tx.Fields` names is taken: the call is the one that was given.
 */
const sendable = (
  fields: Tx.Fields,
  request: Pick<Parameters<Sender["Service"]["submit"]>[0], "delegate" | "fields">,
): Effect.Effect<Tx.Fields, TxUnsupported> => {
  const { sidecar } = fields;
  if (sidecar !== undefined) return Effect.fromResult(sidecar.prepare(set(fields), request));
  return blobbed(fields)
    ? Effect.fail(unsendable("The blobs are not there: set `sidecar`, which Blob.sidecar makes"))
    : Effect.succeed(set(fields));
};

/** A transaction as it would be signed, for whether it can be: its bytes are not kept. */
const signable = (transaction: Unsigned) => {
  const refused = uncreatable(transaction, transaction);
  if (refused !== undefined) return Effect.fail(refused);
  return Effect.mapError(Effect.fromResult(Encode.encode(transaction)), ({ reason, message }) =>
    reason === "UnsupportedType" ? unsendable(message) : failed("Unknown", message),
  );
};

/**
 * What a transaction went out with, as the fields that would send it again:
 * the nonce it took, its gas, its fees, its authorizations, the names of its blobs, and the
 * access list or the type that were set. A field it does not have is left out, and so are the
 * blobs themselves: a pending is stored, and a blob is 262 kB of hex.
 */
const sentWith = (transaction: Prepared, nonce: number): Tx.Fields =>
  set({ ...transaction, nonce });

/** Whether what is signed goes to the node of the transport. A program may send it elsewhere. */
const toTheNode = Effect.map(Broadcast, ({ send }) => send === sendRawTransaction);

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

  /** Every transaction with all but its nonce, from the fees and the gas of each. */
  const assemble = (
    chainId: number,
    calls: ReadonlyArray<Call.Encoded>,
    fields: ReadonlyArray<Tx.Fields>,
    fees: ReadonlyArray<Tx.Fields>,
    gas: ReadonlyArray<bigint | undefined>,
  ): ReadonlyArray<Prepared> =>
    calls.map((call, index) => ({
      ...call,
      ...fields[index],
      ...fees[index],
      chainId,
      gas: gas[index] ?? 0n,
    }));

  /** The fees of each transaction. */
  const feesOn = (fields: ReadonlyArray<Tx.Fields>, market: Fees.Market) =>
    Effect.forEach(fields, (fields) => {
      const fees = Fees.of(fields, market);
      return fields.sidecar?.priced(fees, fields, market !== Fees.nothing) ?? fees;
    });

  /**
   * What is impossible is found before the node is asked anything: a type that
   * is not sent from here, a deployment that carries authorizations, a tip
   * above its cap, several calls on a chain that measures none together. Each
   * transaction is tried with nothing for what is still to be asked.
   */
  const possible = Effect.fnUntraced(function* (
    chainId: number,
    calls: ReadonlyArray<Call.Encoded>,
    fields: ReadonlyArray<Tx.Fields>,
  ) {
    yield* Gas.measurable(chainId, fields);
    const fees = yield* feesOn(fields, Fees.nothing);
    const gas = fields.map(({ gas }) => gas);
    // encoded and not hashed: whether it can be is all that is asked here
    yield* Effect.forEach(assemble(chainId, calls, fields, fees, gas), (draft) =>
      signable({ ...draft, nonce: draft.nonce ?? 0 }),
    );
  });

  /**
   * Every transaction with all but its nonce: what `fields` set, and the
   * node's suggestion for the rest.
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
    measure: (blockGas: Fees.Market["blockGas"]) => Effect.Effect<ReadonlyArray<bigint>, E, R>,
    /** What else is asked in the same round. */
    besides: Effect.Effect<void, E2, R2> = Effect.void as Effect.Effect<void, E2, R2>,
  ) {
    const market = yield* Fees.market;
    const asked = yield* Effect.all(
      {
        own: Effect.mapError(
          Effect.all(
            { fees: feesOn(fields, market), gas: measure(market.blockGas) },
            { concurrency: "unbounded" },
          ),
          explained,
        ),
        besides,
      },
      { concurrency: "unbounded" },
    );
    return assemble(chainId, calls, fields, asked.own.fees, asked.own.gas);
  });

  /**
   * Signs a transaction at a nonce and hands it to the network. It is kept, to be sent again if
   * the node forgets it, or never got it: beside a later send, or by a wait on this transport. It
   * takes `count` nonces.
   */
  const sendAs =
    <N extends undefined>(place: Place<N>) =>
    (transaction: Prepared, count = 1) =>
      Effect.fnUntraced(function* (nonce: number) {
        const counter = yield* Counter.of(address, transaction.chainId);
        const shown = yield* toTheNode;
        const content = contentOf(transaction);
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
          Effect.fnUntraced(function* (leaves) {
            const { hash: signed, raw } = yield* sign({ ...transaction, nonce });
            leaves(kept(signed, raw, false, 0));
            const { hash, doubt } = yield* deliver({ hash: signed, raw });
            const now = yield* Clock.currentTimeMillis;
            return { ...kept(hash, raw, doubt === undefined, now), hash, content, doubt };
          }),
          count,
        );
        if (sent === undefined) return sent;
        const { hash, doubt } = sent;
        if (doubt !== undefined) Counter.doubt(counter);
        return { hash, nonce, content, doubt };
      });
  const send = sendAs<never>(Counter.at);

  /**
   * An empty transaction of the account to itself: what takes a nonce nothing else will. Its gas is
   * measured. It is not 21,000 on every chain: Arbitrum adds the price of the bytes on Ethereum.
   */
  const filling = Effect.fnUntraced(function* (chainId: number, nonce: number) {
    const market = yield* Fees.market;
    const nothing = empty(address);
    const { fees, gas } = yield* Effect.all(
      { fees: Fees.of({}, market), gas: Gas.alone(address, nothing, {}, market.blockGas) },
      { concurrency: "unbounded" },
    );
    const transaction = { ...nothing, ...fees, chainId, gas: gas.limit };
    return yield* sendAs<undefined>(Counter.inHole)(transaction)(nonce);
  });
  const fill = (chainId: number) => (nonce: number) => filling(chainId, nonce);

  /**
   * One transaction: at the next nonce of the account, or at the one its fields set, which does
   * not go through `nonces`. Once it is accepted, the counter is past it either way. `count` is
   * how many nonces it takes: its own, and one for each authorization of the account it carries.
   */
  const one = <A, E, R>(
    chainId: number,
    nonce: number | undefined,
    count: number,
    send: (nonce: number) => Effect.Effect<A, E, R>,
  ) =>
    nonce === undefined
      ? nonces.use(address, chainId, send, count).pipe(Effect.provideService(Filler, fill(chainId)))
      : send(nonce);

  return {
    accounts: Effect.succeed([address]),
    capabilities: (asked) => Effect.as(held(asked), capabilities),
    submit: Effect.fnUntraced(function* (request) {
      const { calls, atomic, from, chainId, capabilities: asked, delegate: wanted } = request;
      const { fields: given } = request;
      yield* held(from);
      if (atomic && calls.length > 1) {
        return yield* new TxUnsupported({
          reason: "atomic",
          message:
            "A local signer sends one transaction per call: several calls cannot succeed or fail as one",
        });
      }
      const lacking = required(asked);
      if (lacking !== undefined) {
        return yield* new TxUnsupported({
          reason: "capability",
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
      yield* possible(chainId, calls, drafts);

      /** How many nonces each transaction takes. */
      const counts = own.map(
        ({ length }, index) => 1 + length + (index === 0 && delegate !== undefined ? 1 : 0),
      );
      const counter = yield* Counter.of(address, chainId);
      const shown = yield* toTheNode;
      const chosen = fields.flatMap(({ nonce }) => nonce ?? []);
      // The signer picks a nonce, and something is asked of the node anyway: what the node has is
      // asked with it, and nothing is sent behind a gap. With nothing to ask, a send is one
      // request: it goes first, and the look is beside it, now and then.
      const looks =
        shown &&
        chosen.length < calls.length &&
        (fields.some(isOpen) || Counter.inDoubt(counter) || counter.missing !== undefined);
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
       * gas refuses for the account first: it cannot pay.
       */
      const ready = <E = never, R = never>(
        standing: Standing | undefined,
        besides?: Effect.Effect<void, E, R>,
      ) =>
        prepare(
          chainId,
          calls,
          drafts,
          (blockGas) => Gas.of(from, calls, drafts, blockGas, standing && { [from]: standing }),
          besides,
        );
      // with an authorization of the account, the nonce of the first transaction is known
      const signs = own.findIndex((own) => own.length > 0);
      const at = fields[signs]?.nonce;
      let prepared: ReadonlyArray<Prepared> =
        delegate === undefined
          ? yield* ready(at === undefined ? at : { nonce: at - signs }, looking)
          : yield* Effect.as(looking, []);

      /**
       * The first transaction, in which the account delegates: prepared once its nonce is known.
       */
      const delegating = (delegate: NonNullable<typeof wanted>) =>
        Effect.fnUntraced(function* (nonce: number) {
          const measured = yield* ready({ nonce, code: toCode(delegate.address) });
          const authorization = yield* delegate.authorize(nonce + 1 + (own[0]?.length ?? 0));
          const { authorizationList } = carrying(first, authorization);
          prepared = measured.map((each, index) =>
            index === 0 ? { ...each, authorizationList } : each,
          );
          return yield* send(prepared[0]!, counts[0])(nonce);
        });

      const hashes: Array<Hash.Hash> = [];
      const used: Array<number> = [];
      const contents: Array<Hash.Hash> = [];
      const sent = (): Tx.Transactions => ({
        _tag: "Transactions",
        hashes: [...hashes],
        nonces: [...used],
        // what each one went out with: enough to send another one in its place
        fields: used.map((nonce, index) => sentWith(prepared[index]!, nonce)),
        contents: [...contents],
        calls: calls.slice(0, used.length),
        from,
        chainId,
      });
      const stopped = (cause: TxPartial["cause"]) =>
        new TxPartial({ sent: sent(), failedAt: hashes.length, receipts: [], cause });
      for (const [index, { nonce: at }] of fields.entries()) {
        const delegates = index === 0 && delegate !== undefined;
        const count = counts[index]!;
        const { hash, nonce, content, doubt } = yield* one(
          chainId,
          at,
          count,
          delegates ? delegating(delegate) : send(prepared[index]!, count),
        ).pipe(
          Effect.mapError(explained),
          Effect.mapError((error) =>
            index === 0 || error._tag === "EstimateReverted" ? error : stopped(error),
          ),
        );
        hashes.push(hash);
        used.push(nonce);
        contents.push(content);
        // two minutes with no answer: the next one would wait as long, behind this one
        if (doubt !== undefined && hashes.length < calls.length) return yield* stopped(doubt);
      }
      if (shown && (ahead || (yield* Look.isDue(counter)))) {
        yield* Effect.forkDetach(Look.beside(counter));
      }
      return sent();
    }),
    replace: Effect.fnUntraced(function* ({ call, from, chainId, fields, replaces }) {
      yield* held(from);
      yield* onChain(chainId);
      const set = yield* sendable(fields, { fields });
      const own = yield* Effect.fromResult(ownOf(address, chainId, set));
      const instead = sendAs<undefined>((counter, nonce, sending, count) =>
        Counter.instead(counter, nonce, replaces, sending, count),
      );
      const { nonce, gas } = fields;
      return yield* instead(
        { ...call, ...set, gas, chainId },
        1 + own.length,
      )(nonce).pipe(
        Effect.map((sent) => sent?.hash),
        // something is mined there: these bytes went nowhere
        Effect.catchIf(
          (error) => Refusals.of(error) === "nonceTooLow",
          () => Effect.undefined,
        ),
        Effect.mapError(explained),
      );
    }),
    status: (handle) =>
      Effect.fail(
        failed(
          "UnknownBatch",
          `A local signer gives transaction hashes and no handle: it knows none of the kind "${handle.kind}"`,
        ),
      ),
    signTransaction: Effect.fnUntraced(function* (asked, call, given) {
      yield* held(asked);
      const fields = yield* sendable(given, { fields: given });
      const chainId = yield* transportChainId;
      const own = yield* Effect.fromResult(ownOf(address, chainId, fields));
      yield* possible(chainId, [call], [fields]);
      const under =
        own.length > 0 && fields.nonce !== undefined
          ? { [address]: { nonce: fields.nonce } }
          : undefined;
      const [transaction] = yield* prepare(chainId, [call], [fields], (blockGas) =>
        Effect.map(Gas.alone(address, call, fields, blockGas, under), ({ limit }) => [limit]),
      );
      if (transaction === undefined) return yield* failed("Unknown", "No call was given");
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
