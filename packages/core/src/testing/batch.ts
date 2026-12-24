/**
 * Several calls as one transaction of an account, all or nothing: what a
 * wallet that batches does, here on a test node. The code of
 * `contracts/Batch.sol` is put at the account's own address, the account
 * sends itself one transaction that carries the calls, and its own code is put
 * back once that transaction is mined.
 */
import { Effect, type Scope, Semaphore } from "effect";
import { ask } from "../internal/ask.ts";
import { runtime } from "../internal/bytecode/Batch.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import { setCode } from "../rpc/namespaces/anvil/state.ts";
import { getBlockByNumber } from "../rpc/namespaces/eth/blocks.ts";
import { estimateGas } from "../rpc/namespaces/eth/execution.ts";
import { sendTransaction } from "../rpc/namespaces/eth/sending.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import { getTransactionByHash, getTransactionReceipt } from "../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type * as TransactionRequest from "../rpc/shapes/execution/TransactionRequest.ts";
import { added } from "../signer/local/gasMargin.ts";
import { type Error, Transport } from "../transport/service.ts";
import { pack, type Packed } from "../tx/simulate/pack.ts";

/**
 * The transaction an account sends itself to run the calls. Its data is what
 * `Batch.sol` reads, which is what the executor of `Tx.simulate` reads too:
 * `[to (20) | value (32) | length (4) | data]*`. It carries no value: each
 * call is paid from the account's own balance. A batch creates no contract:
 * every call has a target.
 */
export const request = (from: Address.Address, calls: ReadonlyArray<Packed>) => ({
  from,
  to: from,
  data: pack(calls),
});

/**
 * The state a batch of `account` is estimated on: the account with the code
 * its transaction will find there.
 */
export const override = (account: Address.Address): StateOverride.StateOverride => ({
  [account]: { code: runtime },
});

/**
 * What a batch that fails reverts with, taken apart: which call failed, and
 * what that call reverted with. `Batch.sol` writes the first before the second.
 */
export const failure = (
  data: Hex.Hex | undefined,
): { readonly call: number; readonly data: Hex.Hex | undefined } =>
  data === undefined || Hex.size(data) < 32
    ? { call: 0, data }
    : { call: Number(BigInt(data.slice(0, 66))), data: `0x${data.slice(66)}` };

// Nothing here has a capability to offer: one asked for without `optional` cannot be given.
export { required } from "../internal/capability.ts";

/**
 * Where a transaction stands: its receipt once it is mined, `"pending"` while
 * the node holds it, `"dropped"` when the node no longer knows it.
 */
export const standing = (
  hash: Hash.Hash,
): Effect.Effect<Receipt.Receipt | "pending" | "dropped", Error, Transport> =>
  Effect.gen(function* () {
    const receipt = yield* ask(getTransactionReceipt(hash));
    if (receipt !== null) return receipt;
    return (yield* ask(getTransactionByHash(hash))) === null ? "dropped" : "pending";
  });

/** The gas limit of the latest block. */
export const blockGas: Effect.Effect<bigint | undefined, Error, Transport> = Effect.map(
  ask(getBlockByNumber("latest", false)),
  (block) => block?.gasLimit,
);

/**
 * The gas a transaction is sent with when none is given: the node's estimate, and the margin a
 * signer with a key adds (`Tx.GasMargin`).
 */
export const gasOf = (
  request: TransactionRequest.TransactionRequest,
  override?: StateOverride.StateOverride,
): Effect.Effect<bigint, Error, Transport> =>
  Effect.flatMap(
    ask(override === undefined ? estimateGas(request) : estimateGas(request, "latest", override)),
    (estimate) => added(estimate, blockGas),
  );

/** An account that has `Batch.sol`'s code for now, and the batches that still need it there. */
interface Placed {
  readonly transport: Transport["Service"];
  readonly account: Address.Address;
  /** The code to put back. */
  readonly own: Hex.Hex;
  readonly pending: Set<Hash.Hash>;
  /** Kept there until the scope closes: the account is a contract. */
  held: boolean;
}

/** Sends batches, and puts back the code of the accounts that sent them. */
export interface Batches {
  /**
   * Sends the calls as one transaction of `from`, on the transport in
   * context, and gives its hash. The account has `Batch.sol`'s code from then
   * on, until {@link Batches.settle} finds the transaction mined or dropped.
   */
  readonly send: (
    from: Address.Address,
    calls: ReadonlyArray<Packed>,
    fields?: Partial<TransactionRequest.TransactionRequest>,
  ) => Effect.Effect<Hash.Hash, Error, Transport>;
  /** Puts back the code of every account whose batches are all mined or dropped. */
  readonly settle: Effect.Effect<void, Error>;
  /** Makes an account of the transport in context a contract, which runs batches, until the scope closes. */
  readonly hold: (account: Address.Address) => Effect.Effect<void, Error, Transport>;
}

/**
 * Batches that leave no account changed: when the scope closes, every account
 * that still has `Batch.sol`'s code gets its own back.
 */
export const make: Effect.Effect<Batches, never, Scope.Scope> = Effect.gen(function* () {
  // One change of code at a time: a second batch must not take the first one's code for the account's own.
  const lock = yield* Semaphore.make(1);
  const placed = new Set<Placed>();

  const restore = (entry: Placed) =>
    ask(setCode(entry.account, entry.own)).pipe(
      Effect.provideService(Transport, entry.transport),
      Effect.andThen(Effect.sync(() => void placed.delete(entry))),
    );

  const place = (transport: Transport["Service"], account: Address.Address) =>
    Effect.gen(function* () {
      const own = yield* ask(getCode(account, "latest"));
      yield* ask(setCode(account, runtime));
      const entry: Placed = { transport, account, own, pending: new Set(), held: false };
      placed.add(entry);
      return entry;
    });

  /** The account with the code of a batch, put there when it is not. */
  const placedAt = (transport: Transport["Service"], account: Address.Address) =>
    Effect.suspend(() => {
      const there = [...placed].find(
        (entry) => entry.transport === transport && entry.account === account,
      );
      return there === undefined ? place(transport, account) : Effect.succeed(there);
    });

  const hold: Batches["hold"] = (account) =>
    Transport.use((transport) =>
      Effect.map(placedAt(transport, account), (entry) => {
        entry.held = true;
      }),
    ).pipe(Semaphore.withPermit(lock));

  const send: Batches["send"] = (from, calls, fields) =>
    Transport.use((transport) =>
      Effect.gen(function* () {
        const entry = yield* placedAt(transport, from);
        const hash = yield* ask(sendTransaction({ ...fields, ...request(from, calls) })).pipe(
          // Nothing left to run: the code has no reason to stay.
          Effect.tapError(() =>
            entry.pending.size === 0 && !entry.held ? Effect.ignore(restore(entry)) : Effect.void,
          ),
        );
        entry.pending.add(hash);
        return hash;
      }),
    ).pipe(Semaphore.withPermit(lock));

  const settleOne = (entry: Placed) =>
    Effect.gen(function* () {
      for (const hash of entry.pending) {
        if ((yield* standing(hash)) !== "pending") entry.pending.delete(hash);
      }
      if (entry.pending.size === 0 && !entry.held) yield* restore(entry);
    }).pipe(Effect.provideService(Transport, entry.transport));

  const settle = Effect.suspend(() =>
    Effect.forEach([...placed], settleOne, { discard: true }),
  ).pipe(Semaphore.withPermit(lock));

  // The node may be gone already: there is nothing left to put back then.
  yield* Effect.addFinalizer(() =>
    Effect.forEach([...placed], (entry) => Effect.ignore(restore(entry)), { discard: true }),
  );
  return { send, settle, hold };
});
