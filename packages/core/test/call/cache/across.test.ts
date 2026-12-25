import { assert, describe, it } from "@effect/vitest";
import { Effect, type Layer } from "effect";
import { TestClock } from "effect/testing";
import { type Address, Call, Erc20 } from "../../../src/index.ts";
import { card, machine, me, MORPHO, Token, token, USDC, wire } from "./machines.ts";

const byText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

describe("the card of the page, counted on the browser's node", () => {
  it.effect("nothing sent: 4 calls in 1 request, then at the next block 1 call in 1 request", () =>
    Effect.gen(function* () {
      const browser = machine({ contract: token });
      // 1.5 held and 2.5 approved, at 6 decimals
      assert.strictEqual(
        yield* browser.run(card(USDC, MORPHO, me)),
        "<p>1.5 USDC, 2.5 approved</p>",
      );
      assert.deepStrictEqual(browser.since(), { calls: 4, requests: 1 });
      browser.node.chain.mine();
      yield* TestClock.adjust("12 seconds");
      yield* browser.run(card(USDC, MORPHO, me));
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
            const html = yield* card(USDC, MORPHO, me);
            return { html, cache: yield* Call.dehydrate };
          }),
        );
        assert.deepStrictEqual(server.since(), { calls: 4, requests: 1 });

        const browser = machine({ contract: token });
        const shown = yield* browser.run(
          Effect.andThen(Call.hydrate(wire(sent.cache)), card(USDC, MORPHO, me)),
        );
        assert.strictEqual(shown, sent.html);
        assert.deepStrictEqual(browser.since(), { calls: 1, requests: 1 });
        browser.node.chain.mine();
        yield* TestClock.adjust("12 seconds");
        yield* browser.run(card(USDC, MORPHO, me));
        assert.deepStrictEqual(browser.since(), { calls: 1, requests: 1 });
      }),
  );

  it.effect(
    "recorded with Call.recorded at latest: symbol, decimals and the allowance, no balance; the balance alone, 1 call in 1 request, then 1 in 1",
    () =>
      Effect.gen(function* () {
        const server = machine({ contract: token });
        const [cache, html] = yield* server.run(card(USDC, MORPHO, me).pipe(Call.recorded));
        const keys = yield* Effect.all([
          Call.cacheKey(Token(USDC).symbol()),
          Call.cacheKey(Token(USDC).decimals()),
          Call.cacheKey(Token(USDC).allowance(me, MORPHO)),
        ]);
        assert.deepStrictEqual(
          Object.keys(cache).sort(byText),
          keys.map((key) => `10:${key}`).sort(byText),
        );

        const browser = machine({ contract: token });
        const shown = yield* browser.run(
          Effect.andThen(Call.hydrate(wire(cache)), card(USDC, MORPHO, me)),
        );
        assert.strictEqual(shown, html);
        assert.deepStrictEqual(browser.since(), { calls: 1, requests: 1 });
        browser.node.chain.mine();
        yield* TestClock.adjust("12 seconds");
        yield* browser.run(card(USDC, MORPHO, me));
        assert.deepStrictEqual(browser.since(), { calls: 1, requests: 1 });
      }),
  );

  it.effect(
    "rendered at one block hash with Call.recorded: nothing asked at that hash, then at latest the symbol, the allowance and the balance in 1 request",
    () =>
      Effect.gen(function* () {
        const server = machine({ contract: token });
        const blockHash = server.node.chain.at(9).hash;
        const [cache, html] = yield* server.run(
          card(USDC, MORPHO, me).pipe(Call.block({ blockHash }), Call.recorded),
        );
        // the four answers, the balance too: an answer at a block hash never changes
        assert.strictEqual(Object.keys(cache).length, 4);

        const browser = machine({ contract: token });
        const resumed = yield* browser.run(
          Effect.andThen(
            Call.hydrate(wire(cache)),
            card(USDC, MORPHO, me).pipe(Call.block({ blockHash })),
          ),
        );
        assert.strictEqual(resumed, html);
        assert.strictEqual(browser.node.requests.length, 0);
        yield* browser.run(card(USDC, MORPHO, me));
        assert.deepStrictEqual(browser.since(), { calls: 3, requests: 1 });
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
      // the symbol ends a day later, decimals never, the allowance a minute later; the balance is
      // not there
      assert.deepStrictEqual(
        entries.map(({ until }) => until),
        [86_400_000, undefined, 60_000],
      );
      const browser = machine({ contract: token });
      yield* browser.run(Call.hydrate(sent));
      yield* TestClock.adjust("365 days");
      yield* browser.run(Effect.all([decimals, decimals]));
      assert.strictEqual(browser.since().calls, 0);
      yield* browser.run(symbol);
      assert.strictEqual(browser.since().calls, 1);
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

describe("two visitors rendered in one process", () => {
  const ALICE = "0x00000000000000000000000000000000000a11ce" as Address.Address;
  const BOB = "0x0000000000000000000000000000000000000b0b" as Address.Address;
  /** One visitor's render: the token's metadata, and their own allowance and balance. */
  const render = (visitor: Address.Address) =>
    Call.all([
      Token(USDC).symbol(),
      Token(USDC).decimals(),
      Token(USDC).allowance(visitor, MORPHO),
      Token(USDC).balanceOf(visitor),
    ]);
  const allowanceOf = (visitor: Address.Address) =>
    Effect.map(Call.cacheKey(Token(USDC).allowance(visitor, MORPHO)), (key) => `10:${key}`);

  /**
   * The second visitor's render under `Call.recorded`, then `Call.dehydrate`, after the first
   * visitor's render: each run through `around`, which gives the memories.
   */
  const afterTwo = (run: <A, E>(effect: Effect.Effect<A, E, any>) => Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      yield* run(render(ALICE));
      const [recorded] = yield* run(render(BOB).pipe(Call.recorded));
      const dehydrated = yield* run(Call.dehydrate);
      return { recorded, dehydrated };
    });

  const holds = ({
    recorded,
    dehydrated,
  }: {
    readonly recorded: Call.Dehydrated;
    readonly dehydrated: Call.Dehydrated;
  }) =>
    Effect.gen(function* () {
      const [alice, bob] = yield* Effect.all([allowanceOf(ALICE), allowanceOf(BOB)]);
      // what the documentation warns of: Call.dehydrate sends the first visitor's allowance
      assert.isTrue(alice in dehydrated && bob in dehydrated);
      // Call.recorded around the second render holds the second visitor's alone
      assert.isFalse(alice in recorded);
      assert.isTrue(bob in recorded);
      assert.strictEqual(Object.keys(recorded).length, 3);
    });

  it.effect(
    "under one Call.caching shared by both: Call.dehydrate holds the first visitor's allowance, Call.recorded around the second render only the second's",
    () =>
      Effect.gen(function* () {
        const server = machine({ contract: token });
        yield* holds(yield* afterTwo(server.run));
      }),
  );

  it.effect("one Call.caching around both renders, outside the transport: the same", () =>
    Effect.gen(function* () {
      const server = machine({ contract: token });
      // one `Call.caching` around everything, the renders run with the transport alone
      const around: Layer.Layer<never> = Call.caching({});
      yield* Effect.provide(
        Effect.gen(function* () {
          yield* holds(yield* afterTwo((effect) => server.node.provide(effect)));
        }),
        around,
      );
    }),
  );

  it.effect(
    "the metadata under memories of its own, after a render: its three keys, none of the render's",
    () =>
      Effect.gen(function* () {
        const server = machine({ contract: token });
        const metadata = Effect.gen(function* () {
          yield* Call.all([Erc20(USDC).symbol(), Erc20(USDC).name(), Erc20(USDC).decimals()]);
          return yield* Call.dehydrate;
        }).pipe(Effect.provide(Call.caching({})));
        yield* server.run(render(ALICE));
        const sent = yield* server.run(metadata);
        const keys = yield* Effect.all([
          Call.cacheKey(Erc20(USDC).symbol()),
          Call.cacheKey(Erc20(USDC).name()),
          Call.cacheKey(Erc20(USDC).decimals()),
        ]);
        assert.deepStrictEqual(
          Object.keys(sent).sort(byText),
          keys.map((key) => `10:${key}`).sort(byText),
        );
      }),
  );
});
