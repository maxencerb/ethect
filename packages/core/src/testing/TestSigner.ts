/** A signer for tests of sending, over the accounts a node has unlocked: no key, no signing code. */
import { Effect, type Layer, Predicate } from "effect";
import type * as Call from "../call/Call.ts";
import { ask } from "../internal/ask.ts";
import { lone } from "../internal/beside.ts";
import { blobbed, set, uncreatable } from "../internal/fields.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import { sendTransaction } from "../rpc/namespaces/eth/sending.ts";
import { getTransactionReceipt } from "../rpc/namespaces/eth/transactions.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type * as TransactionRequest from "../rpc/shapes/execution/TransactionRequest.ts";
import { SignerError } from "../signer/errors.ts";
import { Reverted } from "../signer/Estimate.ts";
import { irreplaceable } from "../signer/irreplaceable.ts";
import { type Both, both, type Sender, type Signer } from "../signer/service.ts";
import { isRefusal } from "../signer/refusals.ts";
import { explained } from "../signer/unsent.ts";
import type { Error } from "../transport/service.ts";
import { reverted } from "../tx/declared.ts";
import { changed, creation, TxLost, TxPartial, TxUnsupported } from "../tx/errors.ts";
import type * as Tx from "../tx/Tx.ts";
import * as Batch from "./batch.ts";

/** What the signer holds, and what it says it can do. */
export interface Options {
  /**
   * What it says of several calls as one, and does with them. `"supported"`
   * and `"ready"` run them as one transaction. Default `"unsupported"`.
   */
  readonly atomic?: "supported" | "ready" | "unsupported";
  /** Whether it says it signs without asking anyone, as a local key does. Default `false`. */
  readonly unattended?: boolean;
  /** The accounts it holds, which the node must have unlocked. Default: `TestSigner.accounts`. */
  readonly accounts?: ReadonlyArray<Address.Address>;
}

type Account = Address.Address;

/**
 * List: the ten accounts anvil starts with, unlocked and with 10,000 ether each. They are those
 * of its published test mnemonic: `const [alice, bob] = TestSigner.accounts`.
 */
export const accounts: readonly [
  Account,
  Account,
  Account,
  Account,
  Account,
  Account,
  Account,
  Account,
  Account,
  Account,
] = [
  "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
  "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc",
  "0x90f79bf6eb2c4f870365e785982e1f101e93b906",
  "0x15d34aaf54267db7d7c367839aaf71a00a2c6a65",
  "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc",
  "0x976ea74026e726554db657fa54763abd0c3a0aa9",
  "0x14dc79964da2c08b23698b3d3cc7ca32193d9955",
  "0x23618e81e3f5cdf7f54c3d65f7fbc0abf5b21e8f",
  "0xa0ee7a142d267c1f36714e4a8f75612f20a79720",
] satisfies ReadonlyArray<Hex.Hex> as never;

/** The kind of the handles it gives: the id of one is the hash of the transaction that ran the calls. */
const KIND = "batch";

const isList = (
  fields: Tx.Fields | ReadonlyArray<Tx.Fields> | undefined,
): fields is ReadonlyArray<Tx.Fields> => Array.isArray(fields);

/**
 * The gas to send a transaction with: what was set, or the node's estimate and
 * the margin of `Tx.GasMargin`, as a signer with a key asks for. A revert found while estimating
 * fails with what `reverted` makes of its data, and nothing is sent. `override` is the state the
 * estimate runs on.
 */
const gasOf = (
  request: TransactionRequest.TransactionRequest,
  reverted: (data: Hex.Hex | undefined) => Reverted,
  override?: StateOverride.StateOverride,
) =>
  request.gas !== undefined
    ? Effect.succeed(request.gas)
    : Batch.gasOf(request, override).pipe(
        Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) =>
          Effect.fail(reverted(data)),
        ),
      );

/** The node was asked to send: what is no refusal is no answer. */
const sending = <A, R>(asked: Effect.Effect<A, Error, R>) =>
  Effect.mapError(asked, (cause) =>
    isRefusal(cause, "eth_sendTransaction")
      ? cause
      : new TxLost({ reason: "unanswered", receipts: [], cause }),
  );

/** The receipts of those that are in a block, as far as the node says. */
const minedOf = (hashes: ReadonlyArray<Hash.Hash>) =>
  Effect.map(
    Effect.forEach(hashes, (hash) =>
      Effect.orElseSucceed(ask(getTransactionReceipt(hash)), () => null),
    ),
    (receipts) => receipts.flatMap((receipt) => receipt ?? []),
  );

/** A node that did not answer is a signer that cannot be reached. */
const unreachable = (error: Error) =>
  error._tag === "RpcError"
    ? new SignerError({ reason: "Unknown", message: error.message, cause: error })
    : new SignerError({ reason: "Disconnected", message: error.message });

const noKey = (what: string) =>
  new SignerError({
    reason: "Unknown",
    message: `TestSigner holds no key, so it signs no ${what}. Use Signer.privateKey with a key of the node, or Signer.wallet over a TestWallet`,
  });

const unsupported = (reason: TxUnsupported["reason"], message: string) =>
  new TxUnsupported({ reason, message });

const service = (
  { atomic = "unsupported", unattended = false, accounts: given = accounts }: Options,
  batches: Batch.Batches,
): Both => {
  /** One call as its own transaction: its hash. */
  const one = (
    from: Address.Address,
    { to, data, value }: Call.Encoded,
    fields: Tx.Fields | undefined,
    alone: boolean,
  ) =>
    Effect.gen(function* () {
      const request = { from, data, value, ...(to === undefined ? {} : { to }), ...set(fields) };
      const gas = yield* gasOf(request, (data) => lone(new Reverted({ call: 0, data }), alone));
      return yield* sending(ask(sendTransaction({ ...request, gas })));
    }).pipe(Effect.mapError(explained));

  /** Each call as its own transaction, in order. One refused after others left is a `TxPartial`. */
  const each = (
    from: Address.Address,
    chainId: number,
    calls: ReadonlyArray<Call.Encoded>,
    fields: (index: number) => Tx.Fields | undefined,
  ) =>
    Effect.gen(function* () {
      const hashes: Array<Hash.Hash> = [];
      const sent = (): Tx.Transactions => ({ _tag: "Transactions", hashes, from, chainId });
      for (const [index, call] of calls.entries()) {
        const hash = yield* one(from, call, fields(index), calls.length === 1).pipe(
          // nobody has the hash of this one, so it is no `TxPartial`: that says which calls are left
          Effect.catchTag("TxLost", (lost) =>
            Effect.flatMap(minedOf(hashes), (receipts) => Effect.fail(changed(lost, { receipts }))),
          ),
          Effect.mapError((error) => {
            if (index === 0 || error._tag === "TxLost") return error;
            const cause =
              error._tag === "EstimateReverted"
                ? reverted({ call: 0, data: error.data, alone: true }, { errors: [] }, [])
                : error;
            return new TxPartial({ sent: sent(), receipts: [], failedAt: index, cause });
          }),
        );
        hashes.push(hash);
      }
      return sent();
    });

  /** Several calls as one transaction: a handle whose id is the hash of that transaction. */
  const asOne = (
    from: Address.Address,
    chainId: number,
    calls: ReadonlyArray<Call.Encoded>,
    fields?: Tx.Fields,
  ) =>
    Effect.gen(function* () {
      if (atomic === "unsupported") {
        return yield* unsupported("atomic", "This TestSigner runs no several calls as one");
      }
      const batch = calls.flatMap(({ to, ...call }) => (to === undefined ? [] : [{ to, ...call }]));
      if (batch.length < calls.length) return yield* creation();
      const request = { ...Batch.request(from, batch), ...set(fields) };
      const gas = yield* gasOf(
        request,
        (data) => new Reverted(Batch.failure(data)),
        Batch.override(from),
      );
      const id = yield* batches.send(from, batch, { ...set(fields), gas }, sending);
      const handle: Tx.Handle = { _tag: "Handle", kind: KIND, id, from, chainId };
      return handle;
    }).pipe(Effect.mapError(explained));

  const held = Effect.succeed(given);
  return {
    signer: {
      accounts: held,
      signMessage: () => Effect.fail(noKey("message")),
      signTypedData: () => Effect.fail(noKey("typed data")),
    },
    sender: {
      accounts: held,
      capabilities: () => Effect.succeed({ atomic, unattended, all: {} }),
      submit: ({ calls, atomic: together, from, chainId, capabilities, fields: set, delegate }) =>
        Effect.gen(function* () {
          if (delegate !== undefined) {
            return yield* unsupported(
              "signing",
              "TestSigner holds no key: its account signs no authorization, so it delegates to nothing",
            );
          }
          const lacking = Batch.required(capabilities);
          if (lacking !== undefined) {
            return yield* unsupported("capability", `TestSigner has no capability "${lacking}"`);
          }
          const fields = (index: number) => (isList(set) ? set[index] : set);
          if (calls.some((_, index) => blobbed(fields(index)))) {
            return yield* unsupported(
              "signing",
              "TestSigner sends no blobs: send them with Signer.privateKey",
            );
          }
          const refused = calls
            .map((call, index) => uncreatable(call, fields(index)))
            .find(Predicate.isNotUndefined);
          if (refused !== undefined) return yield* refused;
          if (calls.length < 2 || !together) return yield* each(from, chainId, calls, fields);
          if (isList(set)) {
            return yield* unsupported(
              "atomic",
              "Several calls run as one are one transaction: it has one set of fields, and not one per call",
            );
          }
          return yield* asOne(from, chainId, calls, set);
        }),
      replace: irreplaceable("test it with `Signer.privateKey`, on anvil"),
      status: (handle) =>
        Effect.gen(function* () {
          if (handle.kind !== KIND) {
            return yield* new SignerError({
              reason: "UnknownBatch",
              message: `TestSigner gave no handle of the kind "${handle.kind}"`,
            });
          }
          // Mined or dropped, the account that sent the calls has its own code back from here on.
          yield* batches.settle;
          const standing = yield* Batch.standing(handle.id as Hash.Hash);
          if (standing === "pending") return { _tag: standing };
          if (standing === "dropped") {
            return yield* new SignerError({
              reason: "UnknownBatch",
              message: `The node does not know the transaction ${handle.id}: it forgot it, or it was started again`,
            });
          }
          const hashes = [standing.transactionHash];
          return {
            _tag: standing.status === "reverted" ? "reverted" : "included",
            hashes,
          } as const;
        }).pipe(
          Effect.mapError((error) => (error._tag === "SignerError" ? error : unreachable(error))),
        ),
      signTransaction: () =>
        Effect.fail(
          unsupported("signing", "TestSigner holds no key: it signs nothing without sending"),
        ),
    },
  };
};

/**
 * A signer over the accounts a node has unlocked: no key, for tests of `Tx`. It provides
 * `Signer.Sender`, and `Signer.Signer` for its accounts: it signs no message.
 * It sends with `eth_sendTransaction` on the transport of whoever calls it, and
 * says of itself what `options` say. When its scope closes, every account it
 * ran several calls as one from has the code it had.
 */
export const layer = (options: Options = {}): Layer.Layer<Signer | Sender> =>
  both(Effect.map(Batch.make, (batches) => service(options, batches)));
