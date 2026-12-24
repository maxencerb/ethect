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
import { Effect, type Result } from "effect";
import type * as Call from "../../call/Call.ts";
import type { TransactionError } from "../../crypto/errors.ts";
import * as Encode from "../../crypto/transaction/encode.ts";
import { required } from "../../internal/capability.ts";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import { contentOf } from "../../internal/content.ts";
import { beyond, set, uncreatable } from "../../internal/fields.ts";
import { callAt } from "../../internal/place.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { TxPartial, TxUnsupported } from "../../tx/errors.ts";
import { toCode } from "../../delegation/code.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { Both, Capabilities, Sender, Three } from "../service.ts";
import { explained } from "../unsent.ts";
import type { Unsigned } from "./account.ts";
import { carrying, ownOf, unsigned } from "./authorizations.ts";
import * as Counter from "./counter.ts";
import { deliver } from "./deliver.ts";
import * as Fees from "./fees.ts";
import * as Gas from "./gas.ts";
import { TRANSFER } from "./gasMargin.ts";
import { Filler, type LocalOptions, Nonces } from "./nonces.ts";
import { onChain } from "./onChain.ts";
import {
  type Authorizations as Authorizes,
  authorizer,
  failed,
  holds,
  type Signatures,
  signer,
} from "./signs.ts";

/** A transaction with every field decided but its nonce, which is taken last. */
type Prepared = Omit<Unsigned, "nonce"> & Pick<Tx.Fields, "nonce">;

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

/** What a local signer can do: sign without asking anyone, one transaction per call. */
const capabilities: Capabilities = { atomic: "unsupported", unattended: true, all: {} };

const unsendable = (type: string | undefined) =>
  new TxUnsupported({
    reason: "signing",
    message: `A local signer sends no transaction of type ${type}`,
  });

/** A transaction as bytes. */
const serialised = <A>(result: Result.Result<A, TransactionError>) =>
  Effect.mapError(Effect.fromResult(result), ({ message }) => failed("Unknown", message));

/**
 * The fields a transaction is sent with, unless they are of one that is not sent from here. Only
 * what `Tx.Fields` names is taken: the call is the one that was given.
 */
const sendable = (fields: Tx.Fields): Effect.Effect<Tx.Fields, TxUnsupported> => {
  const type = beyond(fields);
  return type === undefined ? Effect.succeed(set(fields)) : Effect.fail(unsendable(type));
};

/** A transaction as it would be signed, for whether it can be: its bytes are not kept. */
const signable = (transaction: Unsigned) => {
  const refused = uncreatable(transaction, transaction);
  if (refused !== undefined) return Effect.fail(refused);
  return Effect.mapError(Effect.fromResult(Encode.encode(transaction)), ({ reason, message }) =>
    reason === "UnsupportedType" ? unsendable(transaction.type) : failed("Unknown", message),
  );
};

/**
 * What a transaction went out with, as the fields that would send it again:
 * the nonce it took, its gas, its fees, its authorizations, and the access list
 * or the type that were set. A field it does not have is left out.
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

  /** Every transaction with all but its nonce, from the fees and the gas of each. */
  const assemble = (
    chainId: number,
    calls: ReadonlyArray<Call.Encoded>,
    fields: ReadonlyArray<Tx.Fields>,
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

  /** The fees of each transaction. */
  const feesOn = (fields: ReadonlyArray<Tx.Fields>, market: Fees.Market) =>
    Effect.forEach(fields, (fields) => Fees.of(fields, market));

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
  const prepare = Effect.fnUntraced(function* <E, R>(
    chainId: number,
    calls: ReadonlyArray<Call.Encoded>,
    fields: ReadonlyArray<Tx.Fields>,
    measure: (blockGas: Fees.Market["blockGas"]) => Effect.Effect<ReadonlyArray<bigint>, E, R>,
  ) {
    const market = yield* Fees.market;
    const asked = yield* Effect.all(
      { fees: feesOn(fields, market), gas: measure(market.blockGas) },
      { concurrency: "unbounded" },
    );
    return assemble(chainId, calls, fields, asked.fees, asked.gas);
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
    const empty = { to: address, data: "0x", value: 0n, chainId, gas: TRANSFER } as const;
    return yield* send({ ...empty, ...fees })(nonce);
  });
  const fill = (chainId: number) => (nonce: number) => filling(chainId, nonce);

  /**
   * One transaction: at the next nonce of the account, or at the one its
   * fields set. A nonce that is set does not go through `nonces`. Once it is
   * accepted, the counter is at least past it. `count` is how many nonces it
   * takes: its own, and one for each authorization of the account it carries.
   */
  const one = <A, E, R>(
    chainId: number,
    nonce: number | undefined,
    count: number,
    send: (nonce: number) => Effect.Effect<A, E, R>,
  ) =>
    nonce === undefined
      ? nonces.use(address, chainId, send, count).pipe(Effect.provideService(Filler, fill(chainId)))
      : Effect.tap(send(nonce), () =>
          Effect.map(Counter.of(address, chainId), (counter) =>
            Counter.accepted(counter, nonce, count),
          ),
        );

  return {
    accounts: Effect.succeed([address]),
    capabilities: (asked) => Effect.as(held(asked), capabilities),
    submit: Effect.fnUntraced(function* ({
      calls,
      atomic,
      from,
      chainId,
      capabilities: asked,
      delegate: wanted,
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
      const fields = yield* Effect.forEach(calls, (_, index) =>
        sendable((Array.isArray(given) ? given[index] : given) ?? {}),
      );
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

      /**
       * Every transaction, sent by an account that stands as is said. A node that measures the
       * gas refuses for the account first: it cannot pay.
       */
      const ready = (standing?: Standing) =>
        Effect.mapError(
          prepare(chainId, calls, drafts, (blockGas) =>
            Gas.of(from, calls, drafts, blockGas, standing && { [from]: standing }),
          ),
          explained,
        );
      // with an authorization of the account, the nonce of the first transaction is known
      const signs = own.findIndex((own) => own.length > 0);
      const at = fields[signs]?.nonce;
      let prepared: ReadonlyArray<Prepared> =
        delegate === undefined ? yield* ready(at === undefined ? at : { nonce: at - signs }) : [];

      /** The first transaction, in which the account delegates: prepared once its nonce is known. */
      const delegating = (delegate: NonNullable<typeof wanted>) =>
        Effect.fnUntraced(function* (nonce: number) {
          const measured = yield* ready({ nonce, code: toCode(delegate.address) });
          const authorization = yield* delegate.authorize(nonce + 1 + (own[0]?.length ?? 0));
          const { authorizationList } = carrying(first, authorization);
          prepared = measured.map((each, index) =>
            index === 0 ? { ...each, authorizationList } : each,
          );
          return yield* send(prepared[0]!)(nonce);
        });

      const hashes: Array<Hash.Hash> = [];
      const used: Array<number> = [];
      const sent = (): Tx.Transactions => ({
        _tag: "Transactions",
        hashes: [...hashes],
        nonces: [...used],
        // what each one went out with: enough to send another one in its place
        fields: used.map((nonce, index) => sentWith(prepared[index]!, nonce)),
        contents: used.map((_, index) => contentOf(prepared[index]!)),
        from,
        chainId,
      });
      for (const [index, { nonce: at }] of fields.entries()) {
        const delegates = index === 0 && delegate !== undefined;
        const count = 1 + (own[index]?.length ?? 0) + (delegates ? 1 : 0);
        const { hash, nonce } = yield* one(
          chainId,
          at,
          count,
          delegates ? delegating(delegate) : send(prepared[index]!),
        ).pipe(
          Effect.mapError(explained),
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
          "UnknownBatch",
          `A local signer gives transaction hashes and no handle: it knows none of the kind "${handle.kind}"`,
        ),
      ),
    signTransaction: Effect.fnUntraced(function* (asked, call, given) {
      yield* held(asked);
      const fields = yield* sendable(given);
      const chainId = yield* transportChainId;
      const own = yield* Effect.fromResult(ownOf(address, chainId, fields));
      yield* possible(chainId, [call], [fields]);
      const under =
        own.length > 0 && fields.nonce !== undefined
          ? { [address]: { nonce: fields.nonce } }
          : undefined;
      const [transaction] = yield* Effect.mapError(
        prepare(chainId, [call], [fields], (blockGas) =>
          Effect.map(Gas.alone(address, call, fields, blockGas, under), ({ limit }) => [limit]),
        ),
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

/** The three services of an account that signs authorizations too. */
export const authorizing = (
  signatures: Signatures & Authorizes,
  options?: LocalOptions,
): Three => ({ ...local(signatures, options), authorizer: authorizer(signatures) });
