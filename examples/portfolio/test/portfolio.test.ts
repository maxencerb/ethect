import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { assert, layer } from "@effect/vitest";
import { Effect } from "effect";
import { Call } from "@ethect/core";
import { portfolio } from "../src/portfolio.ts";
import { ALICE, type Asked, BOB, Chains, fresh, held, Local } from "./local.ts";

layer(Chains, { excludeTestServices: true, timeout: "60 seconds" })("a portfolio", (it) => {
  it.effect("finds accounts by name and by address, and what each holds on every chain", () =>
    Effect.gen(function* () {
      const settings = yield* Local;
      const found = yield* portfolio(settings, ["alice.eth", BOB]).pipe(fresh(settings));
      assert.deepStrictEqual(
        found.accounts.map(({ name, address }) => [name, address]),
        [
          ["alice.eth", ALICE.toLowerCase()],
          ["bob.eth", BOB.toLowerCase()],
        ],
      );
      assert.strictEqual(held(found, 1, ALICE)["USDC"], 2_501_000_000n);
      assert.strictEqual(held(found, 8453, ALICE)["USDC"], 1_250_500_000n);
      assert.strictEqual(held(found, 10, BOB)["USDC"], 42_000_000n);
    }),
  );

  it.effect("asks one call of each chain, whatever the number of tokens and accounts", () =>
    Effect.gen(function* () {
      const settings = yield* Local;
      const asked: Asked = {};
      yield* portfolio(settings, ["alice.eth", BOB, "nobody.eth"]).pipe(fresh(settings, asked));
      const calls = settings.chains.map(
        ({ url }) => asked[url]!.filter((request) => request.includes('"eth_call"')).length,
      );
      // Ethereum is asked the names first, then what the accounts hold.
      assert.deepStrictEqual(calls, [2, 1, 1]);
    }),
  );

  it.effect("shows a token without a symbol or decimals, and names one that does not answer", () =>
    Effect.gen(function* () {
      const settings = yield* Local;
      const { chains } = yield* portfolio(settings, [ALICE]).pipe(fresh(settings));
      const nameless = chains[0]!.holdings.find(({ decimals }) => decimals === undefined);
      assert.strictEqual(nameless?.units, 7n);
      assert.match(nameless!.symbol, /^0x.{4}…/);
      assert.strictEqual(chains[0]!.silent.length, 1);
    }),
  );

  it.effect("says what is no name, and what has no address", () =>
    Effect.gen(function* () {
      const settings = yield* Local;
      const { accounts, chains } = yield* portfolio(settings, ["nobody.eth", "a_b..eth"]).pipe(
        fresh(settings),
      );
      assert.deepStrictEqual(
        accounts.map(({ problem }) => problem),
        ["This name has no address.", "This is neither an address nor a name."],
      );
      assert.deepStrictEqual(chains, []);
    }),
  );

  it.effect("shows the other chains when one is down, silent, or not the one it says", () =>
    Effect.gen(function* () {
      const local = yield* Local;
      const [ethereum, base, optimism] = local.chains;
      const mute = yield* Effect.acquireRelease(
        Effect.callback<ReturnType<typeof createServer>>((resume) => {
          const server = createServer(() => {}); // takes a request, and never answers
          server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
        }),
        (server) =>
          Effect.sync(() => {
            server.closeAllConnections();
            server.close();
          }),
      );
      const silent = `http://127.0.0.1:${(mute.address() as AddressInfo).port}`;
      const settings = {
        ...local,
        chains: [ethereum!, { ...base!, url: silent }, { ...optimism!, url: base!.url }],
      };
      const found = yield* portfolio(settings, [ALICE]).pipe(fresh(settings));
      assert.deepStrictEqual(
        found.chains.map(({ problem }) => problem),
        [undefined, "Base does not answer.", "OP Mainnet is not where its node is."],
      );
      assert.strictEqual(held(found, 1, ALICE)["USDC"], 2_501_000_000n);

      const down = { ...local, chains: [ethereum!, { ...base!, url: "http://127.0.0.1:1" }] };
      const other = yield* portfolio(down, [ALICE]).pipe(fresh(down));
      assert.strictEqual(other.chains[1]!.problem, "Base does not answer.");
    }),
  );

  it.effect("asks no symbol again where the server's answers were hydrated", () =>
    Effect.gen(function* () {
      const settings = yield* Local;
      const symbols = (asked: Asked) => Object.values(asked).join().split("95d89b41").length - 1;
      const [onServer, inBrowser]: [Asked, Asked] = [{}, {}];
      const [cache] = yield* portfolio(settings, [ALICE]).pipe(
        Call.recorded,
        fresh(settings, onServer),
      );
      yield* Call.hydrate(cache).pipe(
        Effect.andThen(portfolio(settings, [ALICE])),
        fresh(settings, inBrowser),
      );
      assert.strictEqual(symbols(onServer), 8);
      // The token without one is asked again: it could have one tomorrow.
      assert.strictEqual(symbols(inBrowser), 1);
    }),
  );
});
