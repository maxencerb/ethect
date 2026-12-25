import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { assert } from "@effect/vitest";
import { Console, Effect, Fiber, Semaphore } from "effect";
import { type Address, Erc4626, Ev, Hash, type Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Token, Vault } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import * as VaultCode from "../fixtures/contracts/Vault.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { deploy } from "../harness/deploy.ts";
import { programs } from "../harness/page.ts";
import { eventually, quickly, sendNow } from "../tx/kit.ts";

// The files of `guides/indexer`, taken from the page, over a database in a folder of the test. What
// `Ev.pages` gives after each kind of reorg is in `test/events`.

interface Guide {
  readonly save: (page: Ev.Page<typeof Erc4626.Deposit>) => Effect.Effect<void>;
  readonly ends: Effect.Effect<ReadonlyArray<Ev.Cursor>>;
  readonly index: (
    vault: Address.Address,
    fromBlock: bigint,
  ) => Effect.Effect<void, unknown, Transport.Transport>;
}

/** The tests of a file run together, and the page reads the name of its database as it is loaded. */
const turn = Semaphore.makeUnsafe(1);

/** The files of the page, and what their table holds. */
const guide = Effect.gen(function* () {
  const folder = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "ethect-indexer-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true })),
  );
  const file = join(folder, "deposits.db");
  const page = yield* Effect.sync(() => {
    process.env.DATABASE = file;
  }).pipe(
    Effect.andThen(programs<Guide>("guides/indexer", ["store.ts", "indexer.ts"])),
    Semaphore.withPermit(turn),
  );
  const db = new DatabaseSync(file);
  const table = () =>
    db
      .prepare("SELECT block, assets FROM deposits ORDER BY block, logIndex")
      .all()
      .map(({ block, assets }) => `${String(block)}: ${String(assets)}`);
  return { ...page, table };
});

const quiet = Effect.provideService(Console.Console, {
  ...globalThis.console,
  log: () => {},
  error: () => {},
});

/** A vault, and a way to deposit in it, one block per deposit. */
const setup = Effect.gen(function* () {
  const [alice] = yield* Eth.accounts();
  const token = yield* deploy(TokenCode);
  const vault = yield* deploy(VaultCode, token, 10n ** 18n);
  yield* sendNow(alice!, Token(token).mint(alice!, 10n ** 18n));
  yield* sendNow(alice!, Token(token).approve(vault, 10n ** 18n));
  const first = (yield* Eth.blockNumber()) + 1n;
  return {
    vault,
    first,
    deposit: (assets: bigint) => sendNow(alice!, Vault(vault).deposit(assets, alice!)),
    /** What the chain holds now: what the table must hold. */
    onChain: Effect.map(
      Ev.logs(Erc4626.Deposit, { address: vault, fromBlock: first }),
      (deposits) => deposits.map(({ assets, log }) => `${log.blockNumber}: ${assets}`),
    ),
  };
});

anvil("guides/indexer", (it) => {
  it.effect(
    "the table is what the chain holds, after a reorg while it runs or while it is off",
    () =>
      Effect.gen(function* () {
        const { index, table } = yield* guide;
        const { vault, first, deposit, onChain } = yield* setup;
        const saved = (assets: bigint) =>
          eventually(() => table().at(-1)?.endsWith(`: ${assets}`) === true);

        const one = yield* Effect.forkChild(index(vault, first).pipe(quiet));
        for (const assets of [1n, 2n, 3n]) yield* deposit(assets);
        yield* saved(3n);
        yield* Chain.reorg(2); // takes back 2 and 3
        yield* deposit(4n);
        yield* saved(4n);
        assert.deepStrictEqual(table(), yield* onChain);
        assert.lengthOf(table(), 2);
        yield* Fiber.interrupt(one);

        yield* Chain.reorg(1); // takes back 4, with nothing to see it
        yield* deposit(5n);
        const two = yield* Effect.forkChild(index(vault, first).pipe(quiet));
        yield* saved(5n);
        assert.deepStrictEqual(table(), yield* onChain);
        assert.lengthOf(table(), 2);
        yield* Fiber.interrupt(two);
      }).pipe(quickly),
  );

  it.effect("on another chain, what was saved is replaced from the first block on", () =>
    Effect.gen(function* () {
      const { index, save, ends, table } = yield* guide;
      const { vault, first, deposit, onChain } = yield* setup;
      yield* deposit(1n);
      const events = yield* Ev.logs(Erc4626.Deposit, { address: vault, fromBlock: first });
      yield* deposit(2n);
      // a page of a chain that had other blocks, and one deposit less
      const another = (toBlock: bigint) => ({
        toBlock,
        hash: Hash.keccak256Utf8(`another ${toBlock}`),
      });
      const head = yield* Eth.blockNumber();
      yield* save({
        fromBlock: first,
        ...another(head),
        replaces: false,
        head,
        ends: [another(first), another(head)],
        events,
      });
      assert.deepStrictEqual(yield* ends, [another(first), another(head)]);
      assert.lengthOf(table(), 1);
      const running = yield* Effect.forkChild(index(vault, first).pipe(quiet));
      yield* eventually(() => table().length === 2);
      assert.deepStrictEqual(table(), yield* onChain);
      yield* Fiber.interrupt(running);
    }).pipe(quickly),
  );
});
