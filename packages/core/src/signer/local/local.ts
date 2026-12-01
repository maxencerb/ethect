/**
 * The `Signer` of an account that signs here. `Signer.make`, `Signer.fromSign`
 * and `Signer.privateKey` all provide this one service: they differ in how the
 * account signs, and in nothing else.
 */
import { Effect, type Result } from "effect";
import type * as Call from "../../call/Call.ts";
import * as Message from "../../crypto/Message.ts";
import { toHex } from "../../crypto/signature/hex.ts";
import { recoverable } from "../../crypto/signature/recoverable.ts";
import * as Transaction from "../../crypto/Transaction.ts";
import * as TypedData from "../../crypto/TypedData.ts";
import { required } from "../../internal/capability.ts";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { TxPartial, TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import { SignerError } from "../errors.ts";
import type { Capabilities, Signer } from "../service.ts";
import type { Account, Unsigned } from "./account.ts";
import * as Counter from "./counter.ts";
import { deliver } from "./deliver.ts";
import * as Fees from "./fees.ts";
import * as Gas from "./gas.ts";
import { Filler, type LocalOptions, Nonces } from "./nonces.ts";

/** A transaction with every field decided but its nonce, which is taken last. */
type Prepared = Omit<Unsigned, "nonce"> & Pick<Tx.Fields, "nonce">;

/** What a local signer can do: sign without asking anyone, one transaction per call. */
const capabilities: Capabilities = { atomic: "unsupported", unattended: true, all: {} };

/** The gas of a transfer to an account without code: what an empty transaction costs. */
const TRANSFER_GAS = 21_000n;

const failed = (reason: SignerError["reason"], message: string) =>
  new SignerError({ reason, message });

/** What cannot be hashed or serialised, as the signer's failure: nothing was asked of the account. */
const hashed = <A>(result: Result.Result<A, { readonly message: string }>) =>
  Effect.mapError(Effect.fromResult(result), (error) => failed("Unknown", error.message));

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

/** The service of `account`, which hands out its nonces with `options.nonces`. */
export const service = (
  account: Account,
  { nonces = Nonces.serial }: LocalOptions = {},
): Signer["Service"] => {
  const { address } = account;

  const holds = (asked: Address.Address) =>
    asked === address
      ? Effect.void
      : Effect.fail(
          failed("Unauthorized", `The signer holds ${address}: it cannot sign as ${asked}`),
        );

  /**
   * What the account signed, as its signature of `digest`: 65 bytes or 64, it
   * has to recover the account. A wrong key fails here, before a node sees it.
   */
  const ours = (signature: Hex.Hex, digest: Hash.Hash) =>
    Effect.mapError(Effect.fromResult(recoverable(signature, digest, address)), (error) =>
      failed("InvalidKey", error.message),
    );

  /** A signed transaction: its bytes, and the hash they are known by. */
  const sign = (transaction: Unsigned) =>
    Effect.gen(function* () {
      const digest = yield* serialised(Transaction.digest(transaction));
      const signature = yield* ours(yield* account.signTransaction(transaction), digest);
      const raw = yield* serialised(Transaction.serialize(transaction, signature));
      return { raw, hash: yield* hashed(Transaction.hash(raw)) };
    });

  /**
   * Every transaction with all but its nonce: what `fields` set, and the
   * node's suggestion for the rest.
   *
   * What the fields make impossible to sign is found first, before the node is
   * asked anything: a type this library does not serialise, a tip above its
   * cap. Each transaction is tried with nothing for what is still to be asked.
   */
  const prepare = <E, R>(
    chainId: number,
    calls: ReadonlyArray<Call.Encoded>,
    fields: ReadonlyArray<Tx.Fields>,
    gas: Effect.Effect<ReadonlyArray<bigint>, E, R>,
  ) =>
    Effect.gen(function* () {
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
      yield* Effect.forEach(drafts, (draft) =>
        serialised(Transaction.digest({ ...draft, nonce: draft.nonce ?? 0 })),
      );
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
  const fill = (chainId: number) => (nonce: number) =>
    Effect.gen(function* () {
      const fees = yield* Fees.of({}, yield* Fees.market);
      const empty = { to: address, data: "0x", value: 0n, chainId, gas: TRANSFER_GAS } as const;
      return yield* send({ ...empty, ...fees })(nonce);
    });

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
    capabilities: (asked) => Effect.as(holds(asked), capabilities),
    submit: ({ calls, atomic, from, chainId, capabilities: asked, transaction }) =>
      Effect.gen(function* () {
        yield* holds(from);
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
        const fields = calls.map(
          (_, index) => (Array.isArray(transaction) ? transaction[index] : transaction) ?? {},
        );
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
                    message: `The call at index ${index} was refused after ${index} went out: ${error.message}`,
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
    signMessage: (asked, message) =>
      Effect.gen(function* () {
        yield* holds(asked);
        const digest = yield* hashed(Message.digest({ raw: message }));
        return toHex(yield* ours(yield* account.signMessage(message), digest));
      }),
    signTypedData: (asked, data) =>
      Effect.gen(function* () {
        yield* holds(asked);
        const digest = yield* hashed(TypedData.digest(data));
        return toHex(yield* ours(yield* account.signTypedData(data), digest));
      }),
    signTransaction: (asked, call, fields) =>
      Effect.gen(function* () {
        yield* holds(asked);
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
