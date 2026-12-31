import { DatabaseSync } from "node:sqlite";
import { assert, layer } from "@effect/vitest";
import { Effect } from "effect";
import { HttpRouter } from "effect/http";
import { Address, Transport } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { deployToken, eventually } from "@ethect/examples-devnet";
import { Api } from "../src/api.ts";
import { Indexer } from "../src/Indexer.ts";
import { Store } from "../src/Store.ts";
import {
  ALICE,
  BOB,
  first,
  indexing,
  mint,
  temporaryDatabase,
  token,
  TwoChains,
} from "./support.ts";

const CAROL = Address.makeUnsafe("0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc");

layer(TwoChains, { excludeTestServices: true })("the API", (it) => {
  it.effect("answers from the database, and says what is wrong with a question", () =>
    Effect.gen(function* () {
      const usdc = yield* token;
      const { address, fromBlock } = yield* deployToken("Wrapped Ether", "WETH", 18);
      const weth = { chainId: first.id, address, fromBlock };
      yield* mint(weth, BOB, 1_500_000_000_000_000_000n);
      for (const value of [1n, 2n, 3n]) yield* mint(usdc, ALICE, value * 1_000_000n);

      const database = yield* temporaryDatabase;
      yield* Effect.gen(function* () {
        const { transfers } = yield* Store;
        yield* transfers({ chainId: first.id, limit: 10 }).pipe(
          eventually((rows) => rows.length === 4),
        );
        const services = yield* Effect.context<Indexer | Store>();
        const { handler, dispose } = HttpRouter.toWebHandler(Api, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));
        const get = (path: string) =>
          Effect.promise(async () => {
            const response = await handler(new Request(`http://localhost${path}`), services);
            return { status: response.status, body: (await response.json()) as any };
          });

        const { body: page } = yield* get(`/transfers?chain=${first.id}&account=${ALICE}&limit=2`);
        assert.deepStrictEqual(
          page.rows.map((row: any) => row.amount),
          ["3000000", "2000000"],
        );
        const { body: rest } = yield* get(
          `/transfers?chain=${first.id}&account=${ALICE}&limit=2&before=${page.next}`,
        );
        assert.deepStrictEqual(
          rest.rows.map((row: any) => row.amount),
          ["1000000"],
        );
        assert.isNull(rest.next);

        const { body: ofBoth } = yield* get(
          `/transfers?chain=${first.id}&account=${BOB}&contract=${weth.address}`,
        );
        assert.lengthOf(ofBoth.rows, 1);

        const unknown = yield* get(`/transfers?chain=${first.id}&contract=${BOB}`);
        assert.deepStrictEqual(unknown, {
          status: 404,
          body: { error: `${BOB.toLowerCase()} is not followed on chain ${first.id}` },
        });

        const { body: balances } = yield* get(`/balances/${ALICE}`);
        assert.deepStrictEqual(balances, [
          {
            chainId: first.id,
            token: usdc.address,
            symbol: "USDC",
            decimals: 6,
            units: "6000000",
            amount: "6",
            savedBlock: Number(yield* Eth.blockNumber()),
          },
        ]);

        const { body: bobs } = yield* get(`/balances/${BOB}`);
        assert.strictEqual(bobs[0].amount, "1.5");

        // Somebody whom many paid, on another chain.
        const sqlite = new DatabaseSync(database);
        sqlite.exec(`INSERT INTO transfers
          WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20001)
          SELECT 1, i, 0, '0x', '0x', '${ALICE}', '${CAROL}', '1' FROM n`);
        sqlite.exec(`INSERT INTO transfers VALUES
          (1, 30000, 0, '0x', '0x', '${CAROL}', '${CAROL}', '7')`);
        sqlite.close();
        const store = yield* Store;
        const hers = yield* store.transfers({ chainId: 1, account: CAROL, limit: 2 });
        assert.deepStrictEqual(
          hers.map(({ block }) => block),
          [30_000, 20_001],
        );
        const { status, body } = yield* get(`/balances/${CAROL}`);
        assert.strictEqual(status, 422);
        assert.include(body.error, "more than 20000 transfers");

        for (const [path, culprit] of [
          ["/transfers", "chain"],
          ["/transfers?chain=abc", "chain"],
          ["/transfers?chain=", "chain"],
          ["/transfers?chain=-1", "chain"],
          ["/transfers?chain=1.0", "chain"],
          ["/transfers?chain=1e0", "chain"],
          ["/transfers?chain=%201%20", "chain"],
          ["/transfers?chain=1&limit=1.5", "limit"],
          ["/transfers?chain=1&limit=501", "limit"],
          ["/transfers?chain=1&before=abc:1", "before"],
          ["/transfers?chain=1&before=-1:0", "before"],
          ["/transfers?chain=1&before=1:1e0", "before"],
          ["/balances/0x12", "0x12"],
        ] as const) {
          const { status, body } = yield* get(path);
          assert.strictEqual(status, 400, path);
          assert.include(body.error, culprit);
        }

        for (const list of ["/transfers", "/vault-events"]) {
          const { status, body } = yield* get(`${list}?chain=99`);
          assert.strictEqual(status, 404, list);
          assert.include(body.error, "99");
        }
      }).pipe(Effect.provide(indexing([usdc, weth], database)));
    }).pipe(Transport.on(first)),
  );
});
