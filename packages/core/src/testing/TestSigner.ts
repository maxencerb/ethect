/**
 * A signer for tests of sending, over the accounts a node has unlocked: no key, no signing code.
 */
import { Effect, type Layer, Predicate, Redacted } from "effect";
import type * as Call from "../call/Call.ts";
import { ask } from "../internal/ask.ts";
import { lone } from "../internal/beside.ts";
import { blobbed, listed, ofEach, set, uncreatable } from "../internal/fields.ts";
import { type Failure, unmeasured } from "../internal/halts.ts";
import { leaves, own } from "../internal/limit.ts";
import { Marking } from "../internal/mark.ts";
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
import { feesOf } from "../signer/local/drafts.ts";
import * as Gas from "../signer/local/gas.ts";
import { fitted, type Market, market, twice } from "../signer/local/fees.ts";
import { type Both, both, type Sender, type Signer } from "../signer/service.ts";
import { isRefusal } from "../signer/refusals.ts";
import { unanswered } from "../signer/unanswered.ts";
import { never } from "../signer/undelegated.ts";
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

type Key = Redacted.Redacted<Hex.Hex>;

/**
 * List: the private keys of {@link accounts}, in their order, for a test that signs:
 * `Signer.privateKey(TestSigner.keys[0])`. Everybody knows them: whatever is sent to these accounts
 * on a public chain is taken at once.
 */
export const keys: readonly [Key, Key, Key, Key, Key, Key, Key, Key, Key, Key] = /* @__PURE__ */ (
  [
    "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
    "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
    "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
    "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
    "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
    "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
    "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
    "0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97",
    "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6",
  ] satisfies ReadonlyArray<Hex.Hex>
).map((key) => Redacted.make(key)) as never;

/**
 * The kind of the handles it gives: the id of one is the hash of the transaction that ran the
 * calls.
 */
const KIND = "batch";

/**
 * The gas to send a transaction with: what was set, or the node's estimate and
 * the margin of `Tx.GasMargin`, as a signer with a key asks for. A call that fails while it is
 * estimated fails with what `reverted` makes of it, and nothing is sent. `override` is the state the
 * estimate runs on.
 */
const gasOf = (
  request: TransactionRequest.TransactionRequest,
  reverted: (failure: Failure) => Reverted,
  override?: StateOverride.StateOverride,
) =>
  request.gas !== undefined
    ? Effect.succeed(request.gas)
    : Batch.gasOf(request, override).pipe(
        Effect.catchTag("RpcError", (error) => {
          const failure = unmeasured(error);
          return Effect.fail(failure === undefined ? error : reverted(failure));
        }),
      );

/**
 * The fields of each transaction, with the fees a signer with a key picks under the maxima and by
 * `Tx.Fees`, or its `GasPriceTooHigh` and `FeeTooHigh`. With none of these the node picks them. A
 * `maxFee` is for the gas too, so `measure` gives that first, for all of them.
 */
const priced = Effect.fnUntraced(function* <E, R>(
  fields: ReadonlyArray<Tx.Fields>,
  { maxGasPrice, maxFee }: Tx.Maxima,
  measure: (blockGas: Market["blockGas"]) => Effect.Effect<ReadonlyArray<bigint>, E, R>,
) {
  const suggested = yield* market;
  if ((maxGasPrice ?? maxFee) === undefined && suggested.rule === twice) return fields;
  const mark = yield* Marking;
  const all = yield* Effect.forEach(fields, (one) =>
    Effect.map(feesOf(one, suggested, maxGasPrice, mark), (fees) => ({ ...one, ...fees })),
  );
  if (maxFee === undefined) return all;
  const gas = yield* measure(suggested.blockGas);
  const drafts = all.map((one, index) => ({ ...one, gas: gas[index]! }));
  return yield* fitted(drafts, fields, suggested.base, maxFee, mark);
});

/** The node was asked to send: what is no refusal is no answer. */
const sending = <A, R>(asked: Effect.Effect<A, Error, R>) =>
  Effect.mapError(Effect.andThen(leaves("unnamed"), asked), (cause) =>
    isRefusal(cause, "eth_sendTransaction")
      ? cause
      : new TxLost({ reason: { _tag: "Unanswered" }, receipts: [], cause }),
  );

/** The receipts of those that are in a block, as far as the node says. */
const minedOf = (hashes: ReadonlyArray<Hash.Hash>) =>
  Effect.map(
    Effect.forEach(hashes, (hash) =>
      Effect.orElseSucceed(ask(getTransactionReceipt(hash)), () => null),
    ),
    (receipts) => receipts.flatMap((receipt) => receipt ?? []),
  );

const noKey = (what: string) =>
  new SignerError({
    reason: { _tag: "Unknown" },
    message: `TestSigner holds no key, so it signs no ${what}. Use Signer.privateKey with a key of the node, or Signer.wallet over a TestWallet`,
  });

const unsupported = (reason: TxUnsupported["reason"], message: string) =>
  new TxUnsupported({ reason, message });

const undelegated = () =>
  unsupported(
    { _tag: "Signing" },
    "TestSigner holds no key: its account signs no authorization, so it delegates to nothing",
  );

const unsigned = () =>
  unsupported({ _tag: "Signing" }, "TestSigner holds no key: it signs nothing without sending");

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
      const gas = yield* gasOf(request, (failure) =>
        lone(new Reverted({ call: 0, ...failure }), alone),
      );
      return yield* sending(ask(sendTransaction({ ...request, gas })));
    }).pipe(Effect.mapError(explained));

  /** Each call as its own transaction, in order. One refused after others left is a `TxPartial`. */
  const each = (
    from: Address.Address,
    chainId: number,
    calls: ReadonlyArray<Call.Encoded>,
    fields: ReadonlyArray<Tx.Fields>,
  ) =>
    Effect.gen(function* () {
      const hashes: Array<Hash.Hash> = [];
      const sent = (): Tx.Transactions => ({ _tag: "Transactions", hashes, from, chainId });
      for (const [index, call] of calls.entries()) {
        const hash = yield* one(from, call, fields[index], calls.length === 1).pipe(
          // nobody has the hash of this one, so it is no `TxPartial`: that says which calls are
          // left
          Effect.catchTag("TxLost", (lost) =>
            Effect.flatMap(minedOf(hashes), (receipts) => Effect.fail(changed(lost, { receipts }))),
          ),
          Effect.mapError((error) => {
            if (index === 0 || error._tag === "TxLost") return error;
            const partial = { sent: sent(), receipts: [], failedAt: index };
            if (error._tag !== "EstimateReverted") {
              return new TxPartial({ ...partial, cause: error });
            }
            const { data, cause } = error;
            const known = { call: 0, data, alone: true, ...(cause && { cause }) };
            return new TxPartial({ ...partial, cause: reverted(known, { errors: [] }, []) });
          }),
        );
        hashes.push(hash);
        yield* leaves({ ...sent(), hashes: [...hashes] });
      }
      return sent();
    });

  /** Several calls as one transaction: a handle whose id is the hash of that transaction. */
  const asOne = (
    from: Address.Address,
    chainId: number,
    calls: ReadonlyArray<Call.Encoded>,
    fields?: Tx.Fields | ReadonlyArray<Tx.Fields>,
    maxima: Tx.Maxima = {},
  ) =>
    Effect.gen(function* () {
      if (atomic === "unsupported") {
        return yield* unsupported(
          { _tag: "Atomic" },
          "This TestSigner runs no several calls as one",
        );
      }
      const refused = listed(fields);
      if (refused !== undefined) return yield* refused;
      const batch = calls.flatMap(({ to, ...call }) => (to === undefined ? [] : [{ to, ...call }]));
      if (batch.length < calls.length) return yield* creation();
      const measured = (more: Tx.Fields | undefined) =>
        gasOf(
          { ...Batch.request(from, batch), ...set(more) },
          ({ data, cause }) => new Reverted({ ...Batch.failure(data), ...(cause && { cause }) }),
          Batch.override(from),
        );
      const given = (fields as Tx.Fields | undefined) ?? {};
      const [first] = yield* priced([given], maxima, () =>
        Effect.map(measured(given), (gas) => [gas]),
      );
      const shared = set(first);
      const gas = yield* measured(first);
      const id = yield* batches.send(from, batch, { ...shared, gas }, sending);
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
      capsFees: () => Effect.succeed(true),
      delegates: () => never((_delegate, verb) => (verb === "sent" ? undelegated() : unsigned())),
      submit: own(
        ({
          calls,
          atomic: together,
          from,
          chainId,
          capabilities,
          fields: given,
          delegate,
          ...maxima
        }) =>
          Effect.gen(function* () {
            if (delegate !== undefined) return yield* undelegated();
            const lacking = Batch.required(capabilities);
            if (lacking !== undefined) {
              return yield* unsupported(
                { _tag: "Capability" },
                `TestSigner has no capability "${lacking}"`,
              );
            }
            const fields = ofEach(calls, given);
            if (fields.some(blobbed)) {
              return yield* unsupported(
                { _tag: "Signing" },
                "TestSigner sends no blobs: send them with Signer.privateKey",
              );
            }
            const refused = calls
              .map((call, index) => uncreatable(call, fields[index]))
              .find(Predicate.isNotUndefined);
            if (refused !== undefined) return yield* refused;
            return calls.length > 1 && together
              ? yield* asOne(from, chainId, calls, given, maxima)
              : yield* each(
                  from,
                  chainId,
                  calls,
                  yield* priced(fields, maxima, (blockGas) =>
                    Effect.mapError(Gas.of(from, calls, fields, blockGas), explained),
                  ),
                );
          }),
      ),
      replace: irreplaceable("test it with `Signer.privateKey`, on anvil"),
      status: (handle) =>
        Effect.gen(function* () {
          if (handle.kind !== KIND) {
            return yield* new SignerError({
              reason: { _tag: "UnknownBatch" },
              message: `TestSigner gave no handle of the kind "${handle.kind}"`,
            });
          }
          // Read first: once it is mined or dropped here, it is so for `settle` too, and the account
          // that sent the calls has its own code back from here on.
          const standing = yield* Batch.standing(handle.id as Hash.Hash);
          yield* batches.settle;
          if (standing === "pending") return { _tag: "Pending" } as const;
          if (standing === "dropped") {
            return yield* new SignerError({
              reason: { _tag: "UnknownBatch" },
              message: `The node does not know the transaction ${handle.id}: it forgot it, or it was started again`,
            });
          }
          const hashes = [standing.transactionHash];
          return {
            _tag: standing.status === "reverted" ? "Reverted" : "Included",
            hashes,
          } as const;
        }).pipe(
          Effect.mapError((error) => (error._tag === "SignerError" ? error : unanswered(error))),
        ),
      signTransaction: () => Effect.fail(unsigned()),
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
