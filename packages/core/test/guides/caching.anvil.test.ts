import { assert } from "@effect/vitest";
import { Effect } from "effect";
import type { Address, Hex, Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { programs } from "../harness/page.ts";
import { sendNow } from "../tx/kit.ts";

// The files of `guides/caching`, taken from the page, and what each run asks of the node. How long
// an answer is kept is in `test/call/cache`, under a test clock.

type Row = readonly [balance: bigint, decimals: number, symbol: string, price: bigint];

interface Guide {
  readonly page: (
    token: Address.Address,
    feed: Address.Address,
    me: Address.Address,
  ) => Effect.Effect<Row, unknown, Transport.Transport>;
  readonly quote: (feed: Address.Address) => Effect.Effect<bigint, unknown, Transport.Transport>;
}

const feed = `0x${"fe".repeat(20)}` as Address.Address;
/** Code that answers any call with the first word of its storage. */
const answering = "0x60005460005260206000f3";
const word = (value: bigint): Hex.Hex => `0x${value.toString(16).padStart(64, "0")}`;
const priceIs = (price: bigint) => Anvil.setStorageAt(feed, word(0n), word(price));

anvil("guides/caching", (it) => {
  it.effect(
    "the first run asks for the four, the next for the balance, and quote for the price",
    () =>
      Effect.gen(function* () {
        const { page, quote } = yield* programs<Guide>("guides/caching", ["feed.ts", "page.ts"]);
        const [me] = yield* Eth.accounts();
        const token = yield* deploy(TokenCode);
        yield* sendNow(me!, Token(token).mint(me!, 7n));
        yield* Anvil.setCode(feed, answering);
        yield* priceIs(100n);

        const counting = Counting.make();
        yield* Effect.gen(function* () {
          const [balance, decimals, symbol, price] = yield* page(token, feed, me!);
          assert.deepStrictEqual([balance, price], [7n, 100n]);
          const first = counting.requests.length;

          yield* priceIs(200n);
          yield* sendNow(me!, Token(token).mint(me!, 1n));
          const before = counting.requests.length;
          assert.deepStrictEqual(yield* page(token, feed, me!), [8n, decimals, symbol, 100n]);
          const asked = counting.requests.slice(before);
          assert.isAbove(first, 0);
          // `balanceOf`, alone
          assert.lengthOf(asked, 1);
          assert.match(JSON.stringify(asked[0]), /"data":"0x70a08231/);

          assert.strictEqual(yield* quote(feed), 200n);
          assert.deepStrictEqual(yield* page(token, feed, me!), [8n, decimals, symbol, 200n]);
        }).pipe(counting.provide);
      }),
  );
});
