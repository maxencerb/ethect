/**
 * The `Sender` of an account that signs here: the fees, the gas and the nonce from the node,
 * the signature here, then `eth_sendRawTransaction`. `Signer.make`, `Signer.fromSign` and
 * `Signer.privateKey` provide it with the `Signer` of `signs.ts`, from the same signatures:
 * they differ in how the account signs and whether its signatures are recovered, and in
 * nothing else.
 */
import { Effect, type Result } from "effect";
import type * as Call from "../../call/Call.ts";
import type { TransactionError } from "../../crypto/errors.ts";
import * as Encode from "../../crypto/transaction/encode.ts";
import { required } from "../../internal/capability.ts";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import { beyond, set } from "../../internal/fields.ts";
import { callAt } from "../../internal/place.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { TxPartial, TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { Both, Capabilities, Sender } from "../service.ts";
import type { Unsigned } from "./account.ts";
import * as Counter from "./counter.ts";
import { deliver } from "./deliver.ts";
import * as Fees from "./fees.ts";
import * as Gas from "./gas.ts";
import { Filler, type LocalOptions, Nonces } from "./nonces.ts";
import { failed, holds, type Signatures, signer } from "./signs.ts";

/** A transaction with every field decided but its nonce, which is taken last. */
type Prepared = Omit<Unsigned, "nonce"> & Pick<Tx.Fields, "nonce">;

/** What a local signer can do: sign without asking anyone, one transaction per call. */
const capabilities: Capabilities = { atomic: "unsupported", unattended: true, all: {} };

/** The gas of a transfer to an account without code: what an empty transaction costs. */
const TRANSFER_GAS = 21_000n;

const unsendable = (type: string | undefined) =>
  new TxUnsupported({
    reason: "signing",
    message: `A local signer sends no transaction of type ${type}`,
  });

/** A transaction as bytes. */
const serialised = <A>(result: Result.Result<A, TransactionError>) =>
  Effect.mapError(Effect.fromResult(result), ({ message }) => failed("Unknown", message));

/** The fields a transaction is sent with, unless they are of one that is not sent from here. */
const carried = (fields: Tx.Fields): Effect.Effect<Tx.Fields, TxUnsupported> => {
  const type = beyond(fields);
  return type === undefined ? Effect.succeed(set(fields)) : Effect.fail(unsendable(type));
};

/** A transaction as it would be signed, for whether it can be: its bytes are not kept. */
const signable = (transaction: Unsigned) =>
  Effect.mapError(Effect.fromResult(Encode.encode(transaction)), ({ reason, message }) =>
    reason === "UnsupportedType" ? unsendable(transaction.type) : failed("Unknown", message),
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
const sentWith = (transaction: Prepared, nonce: number): Tx.Fields =>
  set({ ...transaction, nonce });

/** The `Sender` of an account that signs with `signatures`, and hands out its nonces with `options.nonces`. */
export const sender = (
  signatures: Signatures,
  { nonces = Nonces.serial }: LocalOptions = {},
): Sender["Service"] => {
  const { address } = signatures;
  const held = holds(address);

  /** A signed transaction: its bytes, and the hash they are known by. */
  const sign = Effect.fnUntraced(function* (transaction: Unsigned) {
    const digest = yield* serialised(Encode.digest(transaction));
    const signature = yield* signatures.transaction(transaction, digest);
    const bytes = yield* serialised(Encode.encode(transaction, signature));
    // hashed as the bytes they are, rather than read back from their hex
    return { raw: Hex.fromBytes(bytes), hash: Hash.keccak256(bytes) };
  });

  /**
   * Every transaction with all but its nonce: what `fields` set, and the
   * node's suggestion for the rest.
   *
   * What the fields make impossible to sign is found first, before the node is
   * asked anything: a type that is not sent from here, a tip above its
   * cap. Each transaction is tried with nothing for what is still to be asked.
   *
   * Of what `fields` hold, only what `Tx.Fields` names is taken: the call is the one that was given.
   */
  const prepare = Effect.fnUntraced(function* <E, R>(
    chainId: number,
    calls: ReadonlyArray<Call.Encoded>,
    given: ReadonlyArray<Tx.Fields>,
    gas: Effect.Effect<ReadonlyArray<bigint>, E, R>,
  ) {
    const fields = yield* Effect.forEach(given, carried);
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
    yield* Effect.forEach(drafts, (draft) => signable({ ...draft, nonce: draft.nonce ?? 0 }));
    const asked = yield* Effect.all(
      { fees: feesOn(yield* Fees.market), gas },
      { concurrency: "unbounded" },
    );
    return assemble(asked.fees, asked.gas);
  });

  /** Signs a transaction at a nonce and hands it to the network. */
  const send = (transaction: Prepared) => (nonce: number) =>
    Effect.map(Effect.flatMap(sign({ ...transaction, nonce }), deliver), (hash) => ({
      hash,
      nonce,
    }));

  /** An empty transaction of the account to itself: what takes a nonce nothing else will. */
  const filling = Effect.fnUntraced(function* (chainId: number, nonce: number) {
    const fees = yield* Fees.of({}, yield* Fees.market);
    const empty = { to: address, data: "0x", value: 0n, chainId, gas: TRANSFER_GAS } as const;
    return yield* send({ ...empty, ...fees })(nonce);
  });
  const fill = (chainId: number) => (nonce: number) => filling(chainId, nonce);

  /**
   * One transaction: at the next nonce of the account, or at the one it sets.
   * A nonce that is set does not go through `nonces`. Once it is accepted,
   * the counter is at least past it.
   */
  const one = (transaction: Prepared) => {
    const { chainId, nonce } = transaction;
    return nonce === undefined
      ? nonces
          .use(address, chainId, send(transaction))
          .pipe(Effect.provideService(Filler, fill(chainId)))
      : Effect.tap(send(transaction)(nonce), () =>
          Effect.map(Counter.of(address, chainId), (counter) => Counter.accepted(counter, nonce)),
        );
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
      const prepared = yield* prepare(chainId, calls, fields, Gas.of(from, calls, fields));

      const hashes: Array<Hash.Hash> = [];
      const used: Array<number> = [];
      const sent = (): Tx.Transactions => ({
        _tag: "Transactions",
        hashes: [...hashes],
        nonces: [...used],
        // what each one went out with: enough to send another one in its place
        fields: used.map((nonce, index) => sentWith(prepared[index]!, nonce)),
        from,
        chainId,
      });
      for (const [index, transaction] of prepared.entries()) {
        const { hash, nonce } = yield* one(transaction).pipe(
          Effect.mapError((error) =>
            index === 0
              ? error
              : new TxPartial({
                  sent: sent(),
                  failedAt: index,
                  message: `${callAt(index)} was refused after ${index} went out: ${error.message}`,
                }),
          ),
        );
        hashes.push(hash);
        used.push(nonce);
      }
      return sent();
    }),
    status: (handle) =>
      Effect.fail(
        failed(
          "Unknown",
          `A local signer gives transaction hashes and no handle: it knows none of the kind "${handle.kind}"`,
        ),
      ),
    signTransaction: Effect.fnUntraced(function* (asked, call, fields) {
      yield* held(asked);
      const chainId = yield* transportChainId;
      const gas = Effect.map(Gas.single(address, call, fields), (gas) => [gas]);
      const [transaction] = yield* prepare(chainId, [call], [fields], gas);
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
