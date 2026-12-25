/**
 * Several calls as one transaction of an account, all or nothing: what a
 * wallet that batches does, here on a test node. The code of
 * `contracts/Batch.sol` is put at the account's own address, the account
 * sends itself one transaction that carries the calls, and its own code is put
 * back once that transaction is mined.
 */
import { Effect, type Scope, Semaphore } from "effect";
import * as RpcError from "../errors/RpcError.ts";
import { ask } from "../internal/ask.ts";
import { runtime } from "../internal/bytecode/Batch.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import {
  getAutomine,
  getIntervalMining,
  getMiningPaused,
  mine,
} from "../rpc/namespaces/anvil/mining.ts";
import { setCode } from "../rpc/namespaces/anvil/state.ts";
import { getBlockByNumber } from "../rpc/namespaces/eth/blocks.ts";
import { blockNumber } from "../rpc/namespaces/eth/client.ts";
import { estimateGas } from "../rpc/namespaces/eth/execution.ts";
import { sendTransaction } from "../rpc/namespaces/eth/sending.ts";
import { getCode, getTransactionCount } from "../rpc/namespaces/eth/state.ts";
import { getTransactionByHash, getTransactionReceipt } from "../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type * as TransactionRequest from "../rpc/shapes/execution/TransactionRequest.ts";
import { added, type BlockGas } from "../signer/local/gasMargin.ts";
import { isUnknownMethod, notSent } from "../signer/refusals.ts";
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

/** `ASKED` of `Batch.sol`: "which call failed?", in ASCII. */
const ASKED: Hex.Hex = "0x77686963682063616c6c206661696c65643f0000000000000000000000000000";

/**
 * The state a batch of `account` is estimated on: the account with the code
 * its transaction will find there, asked to say which call fails. The
 * transaction itself does not say: no wallet does.
 */
export const override = (account: Address.Address): StateOverride.StateOverride => ({
  [account]: { code: runtime, stateDiff: { [ASKED]: `0x${"1".padStart(64, "0")}` } },
});

/**
 * What an estimate over {@link override} fails with, taken apart: which call
 * failed, and what that call reverted with.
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

/** The latest block, which bounds the gas of a transaction. */
export const blockGas: Effect.Effect<BlockGas | undefined, Error, Transport> = Effect.map(
  ask(getBlockByNumber("latest", false)),
  (block) => block ?? undefined,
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

/** An account with `Batch.sol`'s code, and its node: see {@link Batches.placed}. */
export interface Lent {
  readonly transport: Transport["Service"];
  readonly account: Address.Address;
  readonly own: Hex.Hex;
  readonly pending: ReadonlyArray<Hash.Hash>;
}

/** An account that has `Batch.sol`'s code for now, and the batches that still need it there. */
interface Placed {
  readonly transport: Transport["Service"];
  readonly account: Address.Address;
  /** The code to put back. */
  readonly own: Hex.Hex;
  readonly pending: Set<Hash.Hash>;
  /** Kept there until the scope closes: the account is a contract. */
  held: boolean;
  /** From the memory of a wallet: the node may have been restarted since, and have none of it. */
  readonly remembered?: boolean;
}

/** Sends batches, and puts back the code of the accounts that sent them. */
export interface Batches {
  /**
   * Sends the calls as one transaction of `from`, on the transport in
   * context, and gives its hash. The account has `Batch.sol`'s code from then
   * on, until {@link Batches.settle} finds the transaction mined or dropped.
   * `sending` is given the one request that sends.
   */
  readonly send: <E>(
    from: Address.Address,
    calls: ReadonlyArray<Packed>,
    fields: Partial<TransactionRequest.TransactionRequest>,
    sending: (
      asked: Effect.Effect<Hash.Hash, Error, Transport>,
    ) => Effect.Effect<Hash.Hash, E, Transport>,
  ) => Effect.Effect<Hash.Hash, Error | E, Transport>;
  /**
   * Puts back the code of every account whose batches are all mined or dropped. One that reverted
   * in the last block is followed by an empty block first. When blocks are mined by hand, the code
   * stays until another one is.
   */
  readonly settle: Effect.Effect<void, Error>;
  /**
   * Makes an account of the transport in context a contract, which runs batches, until the scope
   * closes.
   */
  readonly hold: (account: Address.Address) => Effect.Effect<void, Error, Transport>;
  /** The accounts that have `Batch.sol`'s code now, with the code to put back. */
  readonly placed: Effect.Effect<ReadonlyArray<Lent>>;
}

/**
 * Batches that leave no account changed: when the scope closes, every account
 * that still has `Batch.sol`'s code gets its own back.
 */
export const make: Effect.Effect<Batches, never, Scope.Scope> = Effect.suspend(() => over([]));

/** The same, over accounts that `Batches.placed` said have the code. */
export const resume = (lent: ReadonlyArray<Lent>): Effect.Effect<Batches, never, Scope.Scope> =>
  Effect.suspend(() =>
    over(
      lent.map((entry) => ({
        ...entry,
        pending: new Set(entry.pending),
        held: false,
        remembered: true,
      })),
    ),
  );

/** Of a node that sets no code. A wallet that passed on its refusal would seem to have no batches. */
const needsAnvil = RpcError.fromWire({
  code: -32603,
  message: "A batch needs anvil: this node refuses anvil_setCode, which the account runs it with",
  data: notSent,
});

const over = Effect.fnUntraced(function* (found: ReadonlyArray<Placed>) {
  // One change of code at a time: a second batch must not take the first one's code for the
  // account's own.
  const lock = yield* Semaphore.make(1);
  const placed = new Set<Placed>(found);

  const restore = (entry: Placed) =>
    Effect.gen(function* () {
      const there = !entry.remembered || (yield* ask(getCode(entry.account, "latest"))) === runtime;
      if (there) yield* ask(setCode(entry.account, entry.own));
      placed.delete(entry);
    }).pipe(Effect.provideService(Transport, entry.transport));

  const place = (transport: Transport["Service"], account: Address.Address) =>
    Effect.gen(function* () {
      const code = yield* ask(getCode(account, "latest"));
      // Left there by a wallet that is gone, such as one of a page that was closed: no code of its
      // own.
      const own = code === runtime ? "0x" : code;
      // Written down before the node is asked: whoever is stopped meanwhile knows what to put back.
      const entry: Placed = { transport, account, own, pending: new Set(), held: false };
      placed.add(entry);
      yield* ask(setCode(account, runtime)).pipe(
        Effect.mapError((error) => (isUnknownMethod(error) ? needsAnvil : error)),
        Effect.tapError(() =>
          Effect.ensuring(
            Effect.ignore(restore(entry)),
            Effect.sync(() => placed.delete(entry)),
          ),
        ),
      );
      return entry;
    });

  const there = (transport: Transport["Service"], account: Address.Address) =>
    [...placed].find((entry) => entry.transport === transport && entry.account === account);

  /** The account with the code of a batch, put there when it is not. */
  const placedAt = (transport: Transport["Service"], account: Address.Address) =>
    Effect.suspend(() => {
      const entry = there(transport, account);
      return entry === undefined ? place(transport, account) : Effect.succeed(entry);
    });

  const hold: Batches["hold"] = (account) =>
    Transport.use((transport) =>
      Effect.map(placedAt(transport, account), (entry) => {
        entry.held = true;
      }),
    ).pipe(Semaphore.withPermit(lock));

  /** Whether the node mines a block when a transaction arrives, or on a timer. */
  const minesItself = Effect.gen(function* () {
    if (yield* ask(getMiningPaused())) return false;
    return (yield* ask(getAutomine())) || (yield* ask(getIntervalMining())) !== null;
  });

  /**
   * Whether the code can go back without a trace. A batch that reverted is run again after its
   * block to say why, and anvil changes the state of its last block when a code is put back:
   * another block has to follow.
   */
  const isPast = (reverted: ReadonlyArray<bigint>) =>
    Effect.gen(function* () {
      if (reverted.length === 0) return true;
      const head = yield* ask(blockNumber());
      if (reverted.every((number) => number < head)) return true;
      if (!(yield* minesItself)) return false;
      yield* ask(mine());
      return true;
    });

  /** Whether something of the account is not in a block yet. */
  const waits = (account: Address.Address) =>
    Effect.zipWith(
      ask(getTransactionCount(account, "pending")),
      ask(getTransactionCount(account, "latest")),
      (pending, mined) => pending > mined,
      { concurrent: true },
    );

  const settleOne = (entry: Placed) =>
    Effect.gen(function* () {
      const reverted: Array<bigint> = [];
      for (const hash of entry.pending) {
        const stands = yield* standing(hash);
        if (stands === "pending") return;
        // sped up by its user: the one in its place runs the same calls, and needs the same code
        if (stands === "dropped" && (yield* waits(entry.account))) return;
        if (stands !== "dropped" && stands.status === "reverted") reverted.push(stands.blockNumber);
        else entry.pending.delete(hash);
      }
      if (!entry.held && (yield* isPast(reverted))) yield* restore(entry);
    }).pipe(Effect.provideService(Transport, entry.transport));

  const send: Batches["send"] = (from, calls, fields, sending) =>
    Transport.use((transport) =>
      Effect.gen(function* () {
        // The batches before may be over, or gone with the blocks they were in (`evm_revert`): the
        // account has its own code then, and not the one that runs the calls.
        const before = there(transport, from);
        if (before !== undefined) yield* settleOne(before);
        const entry = yield* placedAt(transport, from);
        const hash = yield* sending(
          ask(sendTransaction({ ...fields, ...request(from, calls) })),
        ).pipe(
          // Nothing left to run: the code has no reason to stay.
          Effect.tapError(() =>
            entry.pending.size === 0 && !entry.held ? Effect.ignore(restore(entry)) : Effect.void,
          ),
        );
        entry.pending.add(hash);
        return hash;
      }),
    ).pipe(Semaphore.withPermit(lock));

  const settle = Effect.suspend(() =>
    Effect.forEach([...placed], settleOne, { discard: true }),
  ).pipe(Semaphore.withPermit(lock));

  // The node may be gone already: there is nothing left to put back then.
  yield* Effect.addFinalizer(() =>
    Effect.forEach([...placed], (entry) => Effect.ignore(restore(entry)), { discard: true }),
  );
  const lent = Effect.sync(() =>
    [...placed].map(({ transport, account, own, pending }) => ({
      transport,
      account,
      own,
      pending: [...pending],
    })),
  );
  return { send, settle, hold, placed: lent } satisfies Batches;
});
