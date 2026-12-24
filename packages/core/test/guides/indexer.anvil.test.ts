import { assert } from "@effect/vitest";
import { Effect, Fiber, Stream } from "effect";
import { type Address, Block, Erc4626, Ev } from "../../src/index.ts";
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

// The event of the standard, built in, and what one deposit is once decoded.
const { Deposit } = Erc4626;
type Deposit = Ev.Of<typeof Deposit>;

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

/** The store of the fast way: the one rule in `save`. */
const fast = (first: bigint) => ({
  first,
  deposits: [] as ReadonlyArray<Deposit>,
  cursor: first,
  save(page: Ev.Page<typeof Deposit>) {
    // The one rule: what was saved from the first block of the page on is replaced.
    const kept = this.deposits.filter((deposit) => deposit.log.blockNumber < page.fromBlock);
    this.deposits = [...kept, ...page.events];
    this.cursor = page.toBlock + 1n;
  },
});

/** Deeper than any reorg of the chain. */
const DEPTH = 64n;

/** Where to start: below the last blocks saved, which a reorg can still replace. */
const start = (store: ReturnType<typeof fast>) => {
  const from = store.cursor - DEPTH;
  return from > store.first ? from : store.first;
};

/** The indexer of the fast way: no confirmations, from where `start` says. */
const indexFast = (vault: Address.Address, store: ReturnType<typeof fast>) =>
  Ev.pages(Deposit, { address: vault, fromBlock: start(store) }).pipe(
    Stream.runForEach((page) => Effect.sync(() => store.save(page))),
  );

// Over HTTP the blocks are polled: a test does not wait for the pace of a chain.
const quickly = Effect.provideService(Block.Interval, "20 millis");

/** A vault on the test's anvil, and a way to deposit in it, one block per deposit. */
const setup = Effect.gen(function* () {
  const [alice] = yield* Eth.accounts();
  const token = yield* deploy(TokenCode);
  const vault = yield* deploy(VaultCode, token, 10n ** 18n);
  yield* sendNow(alice!, Token(token).mint(alice!, 10n ** 18n));
  yield* sendNow(alice!, Token(token).approve(vault, 10n ** 18n));
  const first = (yield* Eth.blockNumber()) + 1n;
  return {
    vault,
    /** The first block a deposit can be in. */
    first,
    deposit: (assets: bigint) => sendNow(alice!, Vault(vault).deposit(assets, alice!)),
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
    }).pipe(quickly),
  );

  it.effect("the fast way: a reorg while nothing was indexing is found when it starts", () =>
    Effect.gen(function* () {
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

      const two = yield* Effect.forkChild(indexFast(vault, store));
      yield* eventually(() => store.cursor > after.blockNumber);
      yield* Fiber.interrupt(two);
      assert.deepStrictEqual(
        store.deposits.map((deposit) => deposit.assets),
        [1n, 4n],
      );
      assert.deepStrictEqual(held(store), yield* onChain(vault, first));

      // far from the first block, it starts 64 blocks below the last one saved
      yield* Chain.mine(100);
      const three = yield* Effect.forkChild(indexFast(vault, store));
      yield* eventually(() => store.cursor > after.blockNumber + 100n);
      yield* Fiber.interrupt(three);
      assert.strictEqual(start(store), store.cursor - DEPTH);
    }).pipe(quickly),
  );

  it.effect("the fast way: a reorg below the block it started at is followed", () =>
    Effect.gen(function* () {
      const { vault, first, deposit } = yield* setup;
      const store = fast(first);
      const one = yield* Effect.forkChild(indexFast(vault, store));
      yield* deposit(1n);
      const { blockNumber } = yield* deposit(2n);
      yield* eventually(() => store.cursor > blockNumber);
      yield* Fiber.interrupt(one);

      const two = yield* Effect.forkChild(indexFast(vault, store));
      const third = yield* deposit(3n);
      yield* eventually(() => store.cursor > third.blockNumber);
      // takes back a block of this run, and one of the run before it
      yield* Chain.reorg(2);
      yield* deposit(4n);
      yield* eventually(() => store.deposits.some((deposit) => deposit.assets === 4n));
      yield* Fiber.interrupt(two);
      assert.deepStrictEqual(
        store.deposits.map((deposit) => deposit.assets),
        [1n, 4n],
      );
      assert.deepStrictEqual(held(store), yield* onChain(vault, first));
    }).pipe(quickly),
  );
});
