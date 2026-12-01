import { assert } from "@effect/vitest";
import { Effect, Fiber, Stream } from "effect";
import { Abi, type Address, Block, Ev, type Hash } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Token, Vault } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import * as VaultCode from "../fixtures/contracts/Vault.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { deploy } from "../harness/deploy.ts";
import { eventually, sendNow } from "../tx/kit.ts";

// The indexer of `guides/indexer`, run as the page has it. Only the node, the vault and the
// first block differ: the vault is the fixture one, deployed on the anvil of the test.

// event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)
class Deposit extends Ev.make("Deposit", {
  sender: Abi.indexed(Abi.address),
  owner: Abi.indexed(Abi.address),
  assets: Abi.uint256,
  shares: Abi.uint256,
}) {}

/** The store of the page: in memory, with a cursor. */
const simple = (first: bigint) => ({
  deposits: [] as Array<Deposit>,
  cursor: first, // the first block to read
  save(page: Ev.Page<typeof Deposit>) {
    this.deposits.push(...page.events);
    this.cursor = page.toBlock + 1n; // written with the deposits, in one transaction
  },
});

/**
 * The indexer of the page: the past from the cursor on, then each block once 64 follow it.
 * The page writes the vault as a constant, `VAULT`: here it is the one the test deployed.
 */
const index = (vault: Address.Address, store: ReturnType<typeof simple>) =>
  Ev.pages(Deposit, { address: vault, fromBlock: store.cursor, confirmations: 64 }).pipe(
    Stream.runForEach((page) => Effect.sync(() => store.save(page))),
  );

/** The store of the fast way: the one rule in `save`, and the hash of the last block saved. */
const fast = (first: bigint) => ({
  deposits: [] as ReadonlyArray<Deposit>,
  cursor: first,
  hash: undefined as Hash.Hash | undefined,
  save(page: Ev.Page<typeof Deposit>) {
    // The one rule: what was saved from the first block of the page on is replaced.
    const kept = this.deposits.filter((deposit) => deposit.log.blockNumber < page.fromBlock);
    this.deposits = [...kept, ...page.events];
    this.cursor = page.toBlock + 1n;
    this.hash = page.hash; // the hash of the block before the cursor
  },
});

/** Deeper than any reorg of the chain. */
const DEPTH = 64n;

/** Where to start: the cursor, or earlier when the last block saved is no longer on the chain. */
const start = (store: ReturnType<typeof fast>) =>
  Effect.gen(function* () {
    if (store.hash === undefined) return store.cursor; // nothing was saved yet
    const last = yield* Eth.getBlockByNumber(store.cursor - 1n, false);
    // Replaced while nothing was indexing: start before the reorg, and the rule does the rest.
    return last?.hash === store.hash ? store.cursor : store.cursor - DEPTH;
  });

/** The indexer of the fast way: no confirmations, from where `start` says. */
const indexFast = (vault: Address.Address, store: ReturnType<typeof fast>) =>
  Effect.gen(function* () {
    const fromBlock = yield* start(store);
    yield* Ev.pages(Deposit, { address: vault, fromBlock }).pipe(
      Stream.runForEach((page) => Effect.sync(() => store.save(page))),
    );
  });

// Over HTTP the blocks are polled: a test does not wait for the pace of a chain.
const quickly = Effect.provideService(Block.Interval, "20 millis");

/** A vault on the test's anvil, and a way to deposit in it, one block per deposit. */
const setup = Effect.gen(function* () {
  const [alice] = yield* Eth.accounts();
  const token = Token.at(yield* deploy(TokenCode));
  const vault = yield* deploy(VaultCode, token.name().to!, 10n ** 18n);
  yield* sendNow(alice!, token.mint(alice!, 10n ** 18n));
  yield* sendNow(alice!, token.approve(vault, 10n ** 18n));
  const first = (yield* Eth.blockNumber()) + 1n;
  return {
    vault,
    /** The first block a deposit can be in. */
    first,
    deposit: (assets: bigint) => sendNow(alice!, Vault.at(vault).deposit(assets, alice!)),
  };
});

/** The deposits the chain holds now, as amounts with their block: what a store must hold. */
const onChain = (vault: Address.Address, first: bigint) =>
  Effect.map(Ev.logs(Deposit, { address: vault, fromBlock: first }), (deposits) =>
    deposits.map((deposit) => [deposit.assets, deposit.log.blockNumber]),
  );

const held = (store: { readonly deposits: ReadonlyArray<Deposit> }) =>
  store.deposits.map((deposit) => [deposit.assets, deposit.log.blockNumber]);

anvil("guides/indexer", (it) => {
  it.effect(
    "the simple way: stopped and started again, every deposit once and none taken back",
    () =>
      Effect.gen(function* () {
        const { vault, first, deposit } = yield* setup;
        const store = simple(first);
        const starts: Array<bigint> = [];
        const cursors: Array<bigint> = [];
        const save = store.save.bind(store);
        store.save = (page) => {
          starts.push(page.fromBlock);
          cursors.push(store.cursor);
          save(page);
        };

        yield* deposit(1n);
        yield* deposit(2n);
        const second = yield* Eth.blockNumber();
        // not 64 blocks deep yet: nothing is saved
        const one = yield* Effect.forkChild(index(vault, store));
        yield* Chain.mine(64);
        yield* eventually(() => store.cursor > second);
        yield* Fiber.interrupt(one);
        assert.deepStrictEqual(
          store.deposits.map((deposit) => deposit.assets),
          [1n, 2n],
        );

        // mined while nothing was indexing
        yield* deposit(3n);
        yield* Chain.mine(64);
        const two = yield* Effect.forkChild(index(vault, store));
        // a deposit that a reorg takes back before it is 64 blocks deep is never saved
        yield* deposit(4n);
        yield* Chain.reorg(1);
        const { blockNumber } = yield* deposit(5n);
        yield* Chain.mine(64);
        yield* eventually(() => store.cursor > blockNumber);
        yield* Fiber.interrupt(two);

        assert.deepStrictEqual(
          store.deposits.map((deposit) => deposit.assets),
          [1n, 2n, 3n, 5n],
        );
        assert.deepStrictEqual(held(store), yield* onChain(vault, first));
        // every page started where the one before it ended: nothing was ever replaced
        assert.deepStrictEqual(starts, cursors);
      }).pipe(quickly),
  );

  it.effect("the fast way: a reorg gives a page that starts earlier, and the rule replaces", () =>
    Effect.gen(function* () {
      const { vault, first, deposit } = yield* setup;
      const store = fast(first);
      const running = yield* Effect.forkChild(indexFast(vault, store));
      yield* deposit(1n);
      yield* deposit(2n);
      const { blockNumber } = yield* deposit(3n);
      yield* eventually(() => store.cursor > blockNumber);
      assert.deepStrictEqual(
        store.deposits.map((deposit) => deposit.assets),
        [1n, 2n, 3n],
      );

      // the blocks of 2 and 3 are replaced by blocks that hold nothing
      yield* Chain.reorg(2);
      const after = yield* deposit(4n);
      yield* eventually(() => store.deposits.some((deposit) => deposit.assets === 4n));
      yield* Fiber.interrupt(running);
      assert.deepStrictEqual(
        store.deposits.map((deposit) => deposit.assets),
        [1n, 4n],
      );
      assert.deepStrictEqual(held(store), yield* onChain(vault, first));
      assert.strictEqual(store.cursor, after.blockNumber + 1n);
      assert.strictEqual(store.hash, after.blockHash);
    }).pipe(quickly),
  );

  it.effect("the fast way: a reorg while nothing was indexing is found when it starts", () =>
    Effect.gen(function* () {
      // enough blocks for a start 64 blocks earlier
      yield* Chain.mine(70);
      const { vault, first, deposit } = yield* setup;
      const store = fast(first);
      const one = yield* Effect.forkChild(indexFast(vault, store));
      yield* deposit(1n);
      yield* deposit(2n);
      const { blockNumber } = yield* deposit(3n);
      yield* eventually(() => store.cursor > blockNumber);
      yield* Fiber.interrupt(one);

      // while stopped: the blocks of 2 and 3 are replaced, and a deposit is made
      yield* Chain.reorg(2);
      const after = yield* deposit(4n);
      // the last block saved is no longer on the chain
      assert.strictEqual(yield* start(store), store.cursor - DEPTH);

      const two = yield* Effect.forkChild(indexFast(vault, store));
      yield* eventually(() => store.hash === after.blockHash);
      yield* Fiber.interrupt(two);
      assert.deepStrictEqual(
        store.deposits.map((deposit) => deposit.assets),
        [1n, 4n],
      );
      assert.deepStrictEqual(held(store), yield* onChain(vault, first));

      // and with nothing replaced, it starts at the cursor
      assert.strictEqual(yield* start(store), store.cursor);
    }).pipe(quickly),
  );
});
