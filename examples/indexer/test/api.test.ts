import { assert, layer } from "@effect/vitest";
import { Transport } from "@ethect/core";
import { Effect } from "effect";
import { HttpRouter } from "effect/http";
import { Api } from "../src/api.ts";
import { Indexer } from "../src/Indexer.ts";
import { Store } from "../src/Store.ts";
import {
  ALICE,
  amountsBecome,
  first,
  indexing,
  mint,
  temporaryDatabase,
  token,
  TwoChains,
} from "./support.ts";

layer(TwoChains, { excludeTestServices: true })("the API", (it) => {
  it.effect("answers from the database, and says what is wrong with a question", () =>
    Effect.gen(function* () {
      const usdc = yield* token;
      for (const value of [1n, 2n, 3n]) yield* mint(usdc, ALICE, value * 1_000_000n);

      yield* Effect.gen(function* () {
        yield* amountsBecome(1_000_000, 2_000_000, 3_000_000);
        const services = yield* Effect.context<Indexer | Store>();
        const { handler, dispose } = HttpRouter.toWebHandler(Api, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));
        const get = (path: string) =>
          Effect.promise(async () => {
            const response = await handler(new Request(`http://localhost${path}`), services);
            return { status: response.status, body: (await response.json()) as any };
          });

        const { body: page } = yield* get(`/transfers?chain=${first.id}&limit=2`);
        assert.deepStrictEqual(
          page.rows.map((row: any) => row.amount),
          ["3000000", "2000000"],
        );
        const { body: rest } = yield* get(
          `/transfers?chain=${first.id}&limit=2&before=${page.next}`,
        );
        assert.deepStrictEqual(
          rest.rows.map((row: any) => row.amount),
          ["1000000"],
        );
        assert.isNull(rest.next);

        const { body: balances } = yield* get(`/balances/${ALICE}`);
        assert.deepStrictEqual(balances, [
          {
            chainId: first.id,
            token: usdc.address,
            symbol: "USDC",
            decimals: 6,
            units: "6000000",
            amount: "6",
          },
        ]);

        const noChain = yield* get("/transfers");
        assert.strictEqual(noChain.status, 400);
        assert.include(noChain.body.error, "chain");
        const badAccount = yield* get("/balances/0x12");
        assert.strictEqual(badAccount.status, 400);
        assert.include(badAccount.body.error, "0x12");
      }).pipe(Effect.provide(indexing([usdc], yield* temporaryDatabase)));
    }).pipe(Transport.on(first)),
  );
});
