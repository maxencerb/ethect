import { assert } from "@effect/vitest";
import { Effect, Fiber, Schedule, Stream } from "effect";
import { type Address, Block, Erc4626, Ev, Transport, TransportError } from "../../src/index.ts";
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

/** The store of the page: in memory, with where the last page saved ends. */
const simple = () => ({
  deposits: [] as Array<Deposit>,
  ends: [] as ReadonlyArray<Ev.Cursor>, // where the last page saved ends
  save(page: Ev.Page<typeof Deposit>) {
    this.deposits.push(...page.events);
    // written with the deposits, in one transaction
    this.ends = [{ toBlock: page.toBlock, hash: page.hash }];
  },
});

/** The last block a store has saved. */
const done = (store: { readonly ends: ReadonlyArray<Ev.Cursor> }) =>
  store.ends.at(-1)?.toBlock ?? -1n;

/**
 * The indexer of the page: the past from what was saved on, then each block once 64 follow it.
 * The page writes the vault as a constant, `VAULT`, and its first block: here they are those of
 * the test.
 */
const index = (vault: Address.Address, fromBlock: bigint, store: ReturnType<typeof simple>) =>
  Ev.pages(Deposit, { address: vault, fromBlock, after: store.ends, confirmations: 64 }).pipe(
    Stream.runForEach((page) => Effect.sync(() => store.save(page))),
  );

/** The indexer that a node that is away does not stop. The page waits for 10 seconds. */
const patient = (vault: Address.Address, fromBlock: bigint, store: ReturnType<typeof simple>) =>
  // `suspend`: each start reads the store again
  Stream.suspend(() =>
    Ev.pages(Deposit, { address: vault, fromBlock, after: store.ends, confirmations: 64 }),
  ).pipe(
    Stream.tapError((error) => Effect.logWarning(error.message)),
    Stream.retry(Schedule.spaced("20 millis")),
    Stream.runForEach((page) => Effect.sync(() => store.save(page))),
  );

/** The store of the fast way: the one rule in `save`, and where the last pages end. */
const fast = () => ({
  deposits: [] as ReadonlyArray<Deposit>,
  ends: [] as ReadonlyArray<Ev.Cursor>, // where the last pages end, 64 are enough
  save({ fromBlock, toBlock, hash, events }: Ev.Page<typeof Deposit>) {
    // The one rule: what was saved from the first block of the page on is replaced.
    const deposits = this.deposits.filter((deposit) => deposit.log.blockNumber < fromBlock);
    const ends = this.ends.filter((end) => end.toBlock < fromBlock);
    this.deposits = [...deposits, ...events];
    this.ends = [...ends, { toBlock, hash }].slice(-64);
  },
});

/** The indexer of the fast way: no confirmations. */
const indexFast = (vault: Address.Address, fromBlock: bigint, store: ReturnType<typeof fast>) =>
  Ev.pages(Deposit, { address: vault, fromBlock, after: store.ends }).pipe(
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
        const store = simple();
        const starts: Array<bigint> = [];
        const ends: Array<bigint> = [];
        const save = store.save.bind(store);
        store.save = (page) => {
          starts.push(page.fromBlock);
          ends.push(store.ends.length === 0 ? first : done(store) + 1n);
          save(page);
        };

        yield* deposit(1n);
        yield* deposit(2n);
        const second = yield* Eth.blockNumber();
        // not 64 blocks deep yet: nothing is saved
        const one = yield* Effect.forkChild(index(vault, first, store));
        yield* Chain.mine(64);
        yield* eventually(() => done(store) >= second);
        yield* Fiber.interrupt(one);
        assert.deepStrictEqual(
          store.deposits.map((deposit) => deposit.assets),
          [1n, 2n],
        );

        // mined while nothing was indexing
        yield* deposit(3n);
        yield* Chain.mine(64);
        const two = yield* Effect.forkChild(index(vault, first, store));
        // a deposit that a reorg takes back before it is 64 blocks deep is never saved
        yield* deposit(4n);
        yield* Chain.reorg(1);
        const { blockNumber } = yield* deposit(5n);
        yield* Chain.mine(64);
        yield* eventually(() => done(store) >= blockNumber);
        yield* Fiber.interrupt(two);

        assert.deepStrictEqual(
          store.deposits.map((deposit) => deposit.assets),
          [1n, 2n, 3n, 5n],
        );
        assert.deepStrictEqual(held(store), yield* onChain(vault, first));
        // every page started where the one before it ended: nothing was ever replaced
        assert.deepStrictEqual(starts, ends);
      }).pipe(quickly),
  );

  it.effect("the fast way: a reorg gives a page that starts earlier, and the rule replaces", () =>
    Effect.gen(function* () {
      const { vault, first, deposit } = yield* setup;
      const store = fast();
      const running = yield* Effect.forkChild(indexFast(vault, first, store));
      yield* deposit(1n);
      yield* deposit(2n);
      const { blockNumber } = yield* deposit(3n);
      yield* eventually(() => done(store) >= blockNumber);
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
      assert.deepStrictEqual(store.ends.at(-1), {
        toBlock: after.blockNumber,
        hash: after.blockHash,
      });
    }).pipe(quickly),
  );

  it.effect("the fast way: a reorg while nothing was indexing is found when it starts", () =>
    Effect.gen(function* () {
      const { vault, first, deposit } = yield* setup;
      const store = fast();
      const one = yield* Effect.forkChild(indexFast(vault, first, store));
      // each block is a page: the next deposit is made once it is saved
      for (const assets of [1n, 2n]) {
        const mined = yield* deposit(assets);
        yield* eventually(() => done(store) >= mined.blockNumber);
      }
      const { blockNumber } = yield* deposit(3n);
      yield* eventually(() => done(store) >= blockNumber);
      yield* Fiber.interrupt(one);

      // while stopped: the blocks of 2 and 3 are replaced, and a deposit is made
      yield* Chain.reorg(2);
      const after = yield* deposit(4n);
      const starts: Array<bigint> = [];
      const save = store.save.bind(store);
      store.save = (page) => {
        starts.push(page.fromBlock);
        save(page);
      };

      const two = yield* Effect.forkChild(indexFast(vault, first, store));
      yield* eventually(() => store.ends.at(-1)?.hash === after.blockHash);
      yield* Fiber.interrupt(two);
      assert.deepStrictEqual(
        store.deposits.map((deposit) => deposit.assets),
        [1n, 4n],
      );
      assert.deepStrictEqual(held(store), yield* onChain(vault, first));

      // the first page starts after the last one that was still there, and not at the first block
      assert.strictEqual(starts[0], blockNumber - 1n);
    }).pipe(quickly),
  );

  it.effect("the fast way: a reorg below the block it started at is followed", () =>
    Effect.gen(function* () {
      const { vault, first, deposit } = yield* setup;
      const store = fast();
      const one = yield* Effect.forkChild(indexFast(vault, first, store));
      yield* deposit(1n);
      const { blockNumber } = yield* deposit(2n);
      yield* eventually(() => done(store) >= blockNumber);
      yield* Fiber.interrupt(one);

      const two = yield* Effect.forkChild(indexFast(vault, first, store));
      const third = yield* deposit(3n);
      yield* eventually(() => done(store) >= third.blockNumber);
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

  it.effect("goes on by itself after a node that was away, from the last page saved", () =>
    Effect.gen(function* () {
      const { vault, first, deposit } = yield* setup;
      const store = simple();
      const node = yield* Transport.Transport;
      let away = false;
      const flaky = Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() =>
            away
              ? Effect.fail(
                  new TransportError.TransportError({
                    reason: { _tag: "Unreachable" },
                    message: "The node is away",
                  }),
                )
              : node.request(method, params),
          ),
      });
      const { blockNumber } = yield* deposit(1n);
      yield* Chain.mine(64);
      const running = yield* patient(vault, first, store).pipe(
        Effect.provideService(Transport.Transport, flaky),
        Effect.forkChild,
      );
      yield* eventually(() => done(store) >= blockNumber);
      away = true;
      const missed = yield* deposit(2n);
      yield* Chain.mine(64);
      away = false;
      yield* eventually(() => done(store) >= missed.blockNumber);
      yield* Fiber.interrupt(running);
      assert.deepStrictEqual(
        store.deposits.map((deposit) => deposit.assets),
        [1n, 2n],
      );
    }).pipe(quickly),
  );
});
