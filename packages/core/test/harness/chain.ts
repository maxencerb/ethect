import { Effect } from "effect";
import { type Hash, type Hex } from "../../src/index.ts";
import { Anvil, Eth, Txpool } from "../../src/rpc.ts";

/**
 * Sends 1 wei between the first two dev accounts and returns the receipt.
 *
 * Tests send with `eth_sendTransactionSync`: anvil answers `eth_sendTransaction`
 * before the block is mined, so reading the chain right after would be a race.
 */
export const transfer = Effect.gen(function* () {
  const [from, to] = yield* Eth.accounts();
  return yield* Eth.sendTransactionSync({ from: from!, to: to!, value: 1n });
});

/** The receipt of a transaction, asked for until it is mined. */
export const mined = (hash: Hash.Hash) =>
  Eth.getTransactionReceipt(hash).pipe(
    Effect.repeat({ until: (receipt) => receipt !== null }),
    Effect.map((receipt) => receipt!),
  );

/** Waits until all that was sent is in a block: anvil answers the one who sends it before that. */
export const allMined = Effect.asVoid(
  Effect.repeat(Txpool.status(), { until: ({ pending }) => pending === 0 }),
);

/** Mines `blocks` blocks, one by default. */
export const mine = (blocks = 1) => Anvil.mine(blocks);

/** Turns mining a block per transaction on or off. Off, a transaction stays pending until {@link mine}. */
export const automine = (on: boolean) => Anvil.setAutomine(on);

/** Takes a pending transaction out of the pool, with those its sender queued behind it. */
export const drop = (hash: Hash.Hash) => Anvil.dropTransaction(hash);

/** Runs an effect with no block mined per transaction, and leaves that setting as it found it. */
const withoutAutomine = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.tap(Anvil.getAutomine(), () => Anvil.setAutomine(false)),
    () => effect,
    (on) => Effect.ignore(Anvil.setAutomine(on)),
  );

/**
 * Replaces the last `depth` blocks with new ones, as a reorg does: the same
 * numbers, other hashes. What the lost blocks held is gone, neither mined nor
 * pending. With `keep`, the new blocks hold the same transactions instead, at
 * the same heights.
 *
 * Returns the transactions of the lost blocks, signed and encoded, in order:
 * sending one again (`Eth.sendRawTransaction`) puts it back. Only a
 * transaction of an account the node has a key for can be put back.
 *
 * It does not use `anvil_reorg`: from the same parent, time and transactions,
 * anvil mines the very same block again, so replacing empty blocks would
 * change nothing. The new blocks are a second later than the lost ones.
 */
export const reorg = (depth: number, options: { readonly keep?: boolean } = {}) =>
  Effect.gen(function* () {
    const head = yield* Eth.blockNumber();
    const lost = yield* Effect.forEach(
      Array.from({ length: depth }, (_, index) => head - BigInt(depth - 1 - index)),
      (number) => Effect.map(Eth.getBlockByNumber(number, false), (block) => block!),
    );
    const transactions = yield* Effect.forEach(lost, (block) =>
      Effect.forEach(block.transactions, (hash) =>
        Effect.map(Eth.getRawTransactionByHash(hash), (raw) => raw!),
      ),
    );
    yield* Anvil.rollback(depth);
    yield* Anvil.setNextBlockTimestamp(lost[0]!.timestamp + 1n);
    yield* options.keep
      ? withoutAutomine(
          Effect.forEach(transactions, (block) =>
            Effect.andThen(
              Effect.forEach(block, (raw) => Eth.sendRawTransaction(raw)),
              Anvil.mine(),
            ),
          ),
        )
      : Anvil.mine(depth);
    return transactions.flat() as ReadonlyArray<Hex.Hex>;
  });
