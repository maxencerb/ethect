/**
 * The `Sender` of an account that signs here: the fees, the gas and the nonce from the node,
 * the signature here, then `eth_sendRawTransaction`. `Signer.make`, `Signer.fromSign` and
 * `Signer.privateKey` provide it with the `Signer` of `signs.ts`, from the same signatures:
 * they differ in how the account signs and whether its signatures are recovered, and in
 * nothing else.
 */
import { Clock, Effect, type Result } from "effect";
import type * as Call from "../../call/Call.ts";
import * as Transaction from "../../crypto/Transaction.ts";
import { required } from "../../internal/capability.ts";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import { contentOf, empty } from "../../internal/content.ts";
import * as Lookout from "../../internal/lookout.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { sendRawTransaction } from "../../rpc/namespaces/eth/sending.ts";
import { TxPartial, TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { Both, Capabilities, Sender } from "../service.ts";
import * as Refusals from "../refusals.ts";
import { explained } from "../unsent.ts";
import type { Unsigned } from "./account.ts";
import { Broadcast } from "./broadcast.ts";
import * as Counter from "./counter.ts";
import { deliver } from "./deliver.ts";
import * as Fees from "./fees.ts";
import * as Gas from "./gas.ts";
import * as Look from "./look.ts";
import { Filler, isElsewhere, type LocalOptions, Nonces } from "./nonces.ts";
import { failed, holds, type Signatures, signer } from "./signs.ts";

/** A transaction with every field decided but its nonce, which is taken last. */
type Prepared = Omit<Unsigned, "nonce"> & Pick<Tx.Fields, "nonce">;

/** Where something is sent: `Counter.at`, or one that may send nothing, which is `undefined`. */
type Place<N extends undefined> = <A extends Counter.Kept, E, R>(
  counter: Counter.Counter,
  nonce: number,
  sending: Counter.Sending<A, E, R>,
) => Effect.Effect<A | N, E, R>;

/** What a local signer can do: sign without asking anyone, one transaction per call. */
const capabilities: Capabilities = { atomic: "unsupported", unattended: true, all: {} };

/** A transaction as bytes. A type this library does not serialise is one the signer cannot sign. */
const serialised = <A>(result: Result.Result<A, Transaction.Error>) =>
  Effect.mapError(Effect.fromResult(result), (error) =>
    error.reason === "UnsupportedType"
      ? new TxUnsupported({ reason: "signing", message: error.message })
      : failed("Unknown", error.message),
  );

/** A transaction is for the chain of the transport it is sent on. */
const onChain = (chainId: number) =>
  Effect.flatMap(transportChainId, (actual) =>
    actual === chainId
      ? Effect.void
      : Effect.fail(
          failed(
            "ChainMismatch",
            `The calls are for chain ${chainId}, and the transport in context is on chain ${actual}`,
          ),
        ),
  );

/**
 * What a transaction went out with, as the fields that would send it again:
 * the nonce it took, its gas, its fees, and the access list or the type that
 * were set. A field it does not have is left out.
 */
const sentWith = (
  { gas, maxFeePerGas, maxPriorityFeePerGas, gasPrice, accessList, type }: Prepared,
  nonce: number,
): Tx.Fields =>
  Object.fromEntries(
    Object.entries({
      nonce,
      gas,
      maxFeePerGas,
      maxPriorityFeePerGas,
      gasPrice,
      accessList,
      type,
    }).filter(([, value]) => value !== undefined),
  );

/** Whether what is signed goes to the node of the transport. A program may send it elsewhere. */
const toTheNode = Effect.map(Broadcast, ({ send }) => send === sendRawTransaction);

/** Whether the fields leave something to ask of the node: the gas, or the fees. */
const isOpen = ({ gas, gasPrice, maxFeePerGas, maxPriorityFeePerGas }: Tx.Fields) =>
  gas === undefined ||
  (gasPrice === undefined && (maxFeePerGas === undefined || maxPriorityFeePerGas === undefined));

/** The `Sender` of an account that signs with `signatures`, and hands out its nonces with `options.nonces`. */
export const sender = (
  signatures: Signatures,
  { nonces = Nonces.serial }: LocalOptions = {},
): Sender["Service"] => {
  const { address } = signatures;
  const held = holds(address);

  /** A signed transaction: its bytes, and the hash they are known by. */
  const sign = Effect.fnUntraced(function* (transaction: Unsigned) {
    const digest = yield* serialised(Transaction.digest(transaction));
    const signature = yield* signatures.transaction(transaction, digest);
    const bytes = yield* serialised(Transaction.encode(transaction, signature));
    // hashed as the bytes they are, rather than read back from their hex
    return { raw: Hex.fromBytes(bytes), hash: Hash.keccak256(bytes) };
  });

  /**
   * Every transaction with all but its nonce: what `fields` set, and the
   * node's suggestion for the rest.
   *
   * What the fields make impossible to sign is found first, before the node is
   * asked anything: a type this library does not serialise, a tip above its
   * cap. Each transaction is tried with nothing for what is still to be asked.
   */
  const prepare = Effect.fnUntraced(function* <E, R, E2 = never, R2 = never>(
    chainId: number,
    calls: ReadonlyArray<Call.Encoded>,
    fields: ReadonlyArray<Tx.Fields>,
    gas: Effect.Effect<ReadonlyArray<bigint>, E, R>,
    /** What else is asked in the same round. */
    besides: Effect.Effect<void, E2, R2> = Effect.void as Effect.Effect<void, E2, R2>,
  ) {
    const feesOn = (market: Fees.Market) =>
      Effect.forEach(fields, (fields) => Fees.of(fields, market));
    const assemble = (
      fees: ReadonlyArray<Fees.Fees>,
      gas: ReadonlyArray<bigint | undefined>,
    ): ReadonlyArray<Prepared> =>
      calls.map((call, index) => ({
        ...call,
        ...fields[index],
        ...fees[index],
        chainId,
        gas: gas[index] ?? 0n,
      }));
    const drafts = assemble(
      yield* feesOn(Fees.nothing),
      fields.map(({ gas }) => gas),
    );
    // encoded and not hashed: whether it can be is all that is asked here
    yield* Effect.forEach(drafts, (draft) =>
      serialised(Transaction.encode({ ...draft, nonce: draft.nonce ?? 0 })),
    );
    const asked = yield* Effect.all(
      { fees: feesOn(yield* Fees.market), gas, besides },
      { concurrency: "unbounded" },
    );
    return assemble(asked.fees, asked.gas);
  });

  /**
   * Signs a transaction at a nonce and hands it to the network. It is kept, to be sent again if
   * the node forgets it, or never got it: beside a later send, or by a wait on this transport.
   */
  const sendAs =
    <N extends undefined>(place: Place<N>) =>
    (transaction: Prepared) =>
      Effect.fnUntraced(function* (nonce: number) {
        const counter = yield* Counter.of(address, transaction.chainId);
        const shown = yield* toTheNode;
        const content = contentOf(transaction);
        /** What is kept of it. In doubt, the next look sends it again if the node has not got it. */
        const kept = (hash: Hash.Hash, raw: Hex.Hex, isTaken: boolean, now: number) =>
          shown
            ? { content, hash, raw, at: isTaken ? now : Number.NEGATIVE_INFINITY }
            : { content, hash, raw: undefined, isTaken };
        yield* Lookout.leave({
          account: address,
          chainId: transaction.chainId,
          look: Look.ofWaits(counter),
          word: (asked, now) => Counter.word(counter, asked, now),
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
    const nothing = empty(address);
    const { fees, gas } = yield* Effect.all(
      { fees: Fees.of({}, yield* Fees.market), gas: Gas.single(address, nothing, {}) },
      { concurrency: "unbounded" },
    );
    return yield* sendAs<undefined>(Counter.inHole)({ ...nothing, ...fees, chainId, gas })(nonce);
  });
  const fill = (chainId: number) => (nonce: number) => filling(chainId, nonce);

  /**
   * One transaction: at the next nonce of the account, or at the one it sets, which does not go
   * through `nonces`. Once it is accepted, the counter is past it either way.
   */
  const one = (transaction: Prepared) => {
    const { chainId, nonce } = transaction;
    return nonce === undefined
      ? nonces
          .use(address, chainId, send(transaction))
          .pipe(Effect.provideService(Filler, fill(chainId)))
      : send(transaction)(nonce);
  };

  return {
    accounts: Effect.succeed([address]),
    capabilities: (asked) => Effect.as(held(asked), capabilities),
    submit: Effect.fnUntraced(function* ({
      calls,
      atomic,
      from,
      chainId,
      capabilities: asked,
      fields: given,
    }) {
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
      const fields = calls.map((_, index) => (Array.isArray(given) ? given[index] : given) ?? {});
      const counter = yield* Counter.of(address, chainId);
      const shown = yield* toTheNode;
      const set = fields.flatMap(({ nonce }) => nonce ?? []);
      // The signer picks a nonce, and something is asked of the node anyway: what the node has is
      // asked with it, and nothing is sent behind a gap. With nothing to ask, a send is one
      // request: it goes first, and the look is beside it, now and then.
      const looks =
        shown &&
        set.length < calls.length &&
        (fields.some(isOpen) || Counter.inDoubt(counter) || counter.missing !== undefined);
      // A nonce that was set may leave a gap below it, which only the node can say.
      const ahead = set.some((nonce) => nonce > counter.next);
      const gas = Gas.of(from, calls, fields);
      const unbroken = looks ? Look.before(counter, set, isElsewhere(nonces)) : Effect.void;
      // a node that measures the gas refuses for the account first: it cannot pay
      const prepared = yield* Effect.mapError(
        prepare(chainId, calls, fields, gas, unbroken),
        explained,
      );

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
      for (const transaction of prepared) {
        const { hash, nonce, content, doubt } = yield* one(transaction).pipe(
          Effect.mapError(explained),
          Effect.mapError((error) => (hashes.length === 0 ? error : stopped(error))),
        );
        hashes.push(hash);
        used.push(nonce);
        contents.push(content);
        // two minutes with no answer: the next one would wait as long, behind this one
        if (doubt !== undefined && hashes.length < prepared.length) return yield* stopped(doubt);
      }
      if (shown && (ahead || (yield* Look.isDue(counter)))) {
        yield* Effect.forkDetach(Look.beside(counter));
      }
      return sent();
    }),
    replace: Effect.fnUntraced(function* ({ call, from, chainId, fields, replaces }) {
      yield* held(from);
      yield* onChain(chainId);
      const instead = sendAs<undefined>((counter, nonce, sending) =>
        Counter.instead(counter, nonce, replaces, sending),
      );
      return yield* instead({ ...call, ...fields, chainId })(fields.nonce).pipe(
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
    signTransaction: Effect.fnUntraced(function* (asked, call, fields) {
      yield* held(asked);
      const chainId = yield* transportChainId;
      const gas = Effect.map(Gas.single(address, call, fields), (gas) => [gas]);
      const [transaction] = yield* Effect.mapError(
        prepare(chainId, [call], [fields], gas),
        explained,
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
