import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { Call } from "../../../src/index.ts";
import { card, machine, me, MORPHO, Token, token, USDC, wire } from "./machines.ts";

describe("the card of the page, counted on the browser's node", () => {
  it.effect("nothing sent: 4 calls in 1 request, then at the next block 1 call in 1 request", () =>
    Effect.gen(function* () {
      const browser = machine({ contract: token });
      yield* browser.run(card(USDC, MORPHO));
      assert.deepStrictEqual(browser.since(), { calls: 4, requests: 1 });
      browser.node.chain.mine();
      yield* TestClock.adjust("12 seconds");
      yield* browser.run(card(USDC, MORPHO));
      assert.deepStrictEqual(browser.since(), { calls: 1, requests: 1 });
    }),
  );

  it.effect(
    "hydrated with Call.dehydrate: the balance alone, 1 call in 1 request, then 1 in 1",
    () =>
      Effect.gen(function* () {
        const server = machine({ contract: token });
        const sent = yield* server.run(
          Effect.gen(function* () {
            const html = yield* card(USDC, MORPHO);
            return { html, cache: yield* Call.dehydrate };
          }),
        );
        assert.deepStrictEqual(server.since(), { calls: 4, requests: 1 });

        const browser = machine({ contract: token });
        const shown = yield* browser.run(
          Effect.andThen(Call.hydrate(wire(sent.cache)), card(USDC, MORPHO)),
        );
        assert.strictEqual(shown, sent.html);
        assert.deepStrictEqual(browser.since(), { calls: 1, requests: 1 });
        browser.node.chain.mine();
        yield* TestClock.adjust("12 seconds");
        yield* browser.run(card(USDC, MORPHO));
        assert.deepStrictEqual(browser.since(), { calls: 1, requests: 1 });
      }),
  );

  it.effect(
    "rendered at one block hash with Call.recorded: nothing asked at that hash, then at latest the allowance and the balance in 1 request",
    () =>
      Effect.gen(function* () {
        const server = machine({ contract: token });
        const blockHash = server.node.chain.at(9).hash;
        const [cache, html] = yield* server.run(
          card(USDC, MORPHO).pipe(Call.block({ blockHash }), Call.recorded),
        );
        // the four answers, the balance too: an answer at a block hash never changes
        assert.strictEqual(Object.keys(cache).length, 4);

        const browser = machine({ contract: token });
        const resumed = yield* browser.run(
          Effect.andThen(
            Call.hydrate(wire(cache)),
            card(USDC, MORPHO).pipe(Call.block({ blockHash })),
          ),
        );
        assert.strictEqual(resumed, html);
        assert.strictEqual(browser.node.requests.length, 0);
        yield* browser.run(card(USDC, MORPHO));
        assert.deepStrictEqual(browser.since(), { calls: 2, requests: 1 });
      }),
  );
});

describe("the table of the page: when a hydrated answer ends", () => {
  const symbol = Token(USDC).symbol();
  const decimals = Token(USDC).decimals();
  const allowance = Token(USDC).allowance(me, MORPHO);
  const balance = Token(USDC).balanceOf(me);

  /** The server reads the four at the clock's now, and sends what it keeps. */
  const served = Effect.gen(function* () {
    const server = machine({ contract: token });
    return wire(
      yield* server.run(
        Effect.andThen(Call.all([symbol, decimals, allowance, balance]), Call.dehydrate),
      ),
    );
  });

  it.effect("kept for Infinity: an entry with no until, never asked", () =>
    Effect.gen(function* () {
      const sent = yield* served;
      const entries = Object.values(sent);
      // symbol and decimals have no end; the allowance has; the balance is not there
      assert.deepStrictEqual(
        entries.map(({ until }) => until),
        [undefined, undefined, 60_000],
      );
      const browser = machine({ contract: token });
      yield* browser.run(Call.hydrate(sent));
      yield* TestClock.adjust("365 days");
      yield* browser.run(Effect.all([decimals, symbol, decimals]));
      assert.strictEqual(browser.since().calls, 0);
    }),
  );

  it.effect(
    "a minute's rule read 20 s before: served 40 s, then asked (served at 39 s, asked at 41 s)",
    () =>
      Effect.gen(function* () {
        const sent = yield* served;
        yield* TestClock.adjust("20 seconds");
        const browser = machine({ contract: token });
        yield* browser.run(Effect.andThen(Call.hydrate(sent), allowance));
        assert.strictEqual(browser.since().calls, 0);
        yield* TestClock.adjust("39 seconds");
        yield* browser.run(allowance);
        assert.strictEqual(browser.since().calls, 0);
        yield* TestClock.adjust("2 seconds");
        assert.strictEqual(yield* browser.run(allowance), 2_500_000n);
        assert.strictEqual(browser.since().calls, 1);
        // then kept by the browser's rule, a minute from its own read
        yield* TestClock.adjust("59 seconds");
        yield* browser.run(allowance);
        assert.strictEqual(browser.since().calls, 0);
      }),
  );

  it.effect(
    "the same on a page opened two minutes later: dropped at its first read, and asked",
    () =>
      Effect.gen(function* () {
        const sent = yield* served;
        yield* TestClock.adjust("2 minutes");
        const browser = machine({ contract: token });
        yield* browser.run(Effect.andThen(Call.hydrate(sent), Effect.all([allowance, decimals])));
        assert.strictEqual(browser.since().calls, 1);
        assert.strictEqual(browser.node.requests.length, 1);
      }),
  );

  it.effect("a balance at latest, not kept: no entry, asked", () =>
    Effect.gen(function* () {
      const sent = yield* served;
      assert.strictEqual(
        Object.keys(sent).some((key) => key.includes("0x70a08231")),
        false,
      );
      const browser = machine({ contract: token });
      yield* browser.run(Effect.andThen(Call.hydrate(sent), balance));
      assert.strictEqual(browser.since().calls, 1);
    }),
  );

  it.effect(
    "a read at a block hash, with Call.recorded: an entry with no until, never asked at that hash",
    () =>
      Effect.gen(function* () {
        const server = machine({ contract: token });
        const blockHash = server.node.chain.at(9).hash;
        const [sent] = yield* server.run(balance.pipe(Call.block({ blockHash }), Call.recorded));
        assert.deepStrictEqual(
          Object.values(sent).map(({ until }) => until),
          [undefined],
        );
        const browser = machine({ contract: token });
        yield* browser.run(Call.hydrate(wire(sent)));
        yield* TestClock.adjust("365 days");
        const at = balance.pipe(Call.block({ blockHash }));
        assert.deepStrictEqual(yield* browser.run(Effect.all([at, at])), [1_500_000n, 1_500_000n]);
        assert.strictEqual(browser.node.requests.length, 0);
      }),
  );
});
