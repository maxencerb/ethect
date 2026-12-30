import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { assert, describe, it, layer } from "@effect/vitest";
import { Context, Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Abi, Address, Call, Fn } from "@ethect/core";
import { startChains } from "../contracts/deploy.ts";
import { ethect } from "../src/ethect.ts";
import { type Portfolio, portfolio } from "../src/portfolio.ts";
import { defaults, type Settings } from "../src/settings.ts";

/** Three chains with something in them, started once for the file. */
class Local extends Context.Service<Local, Settings>()("test/Local") {}
const Chains = Layer.effect(
  Local,
  Effect.map(startChains, (chains) => ({ chains })),
);

const ALICE = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const BOB = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

/** What was asked of each node, by its URL: each request, as it was sent. */
type Asked = Record<string, Array<string>>;

/** Runs a program as a new process would: with memories of its own, and what it asked noted. */
const fresh =
  (settings: Settings, asked: Asked = {}) =>
  <A, E>(program: Effect.Effect<A, E, Layer.Success<ReturnType<typeof ethect>>>) => {
    const noted: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST") {
        (asked[request.url.replace(/\/$/, "")] ??= []).push(await request.clone().text());
      }
      return fetch(request);
    };
    return program.pipe(
      Effect.provide(ethect(settings)),
      Effect.provide(Call.caching({ capacity: 1000 })),
      Effect.provideService(FetchHttpClient.Fetch, noted),
    );
  };

// An error is written as the call of a function is: a name that is kept on a server says where.
const { OffchainLookup } = Abi.parse([
  "function OffchainLookup(address sender, string[] urls, bytes data, bytes4 callback, bytes extra)",
]);

/** What an account holds on a chain, as `symbol: units`. */
const held = ({ chains }: Portfolio, id: number, owner: string) =>
  Object.fromEntries(
    (chains.find((chain) => chain.id === id)?.holdings ?? [])
      .filter((holding) => holding.owner === owner.toLowerCase())
      .map(({ symbol, units }) => [symbol, units]),
  );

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
        ({ url }) =>
          asked[Redacted.value(url!)]!.filter((request) => request.includes('"eth_call"')).length,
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
      const silent = Redacted.make(`http://127.0.0.1:${(mute.address() as AddressInfo).port}`);
      const settings = {
        ...local,
        chains: [ethereum!, { ...base!, url: silent }, { ...optimism!, url: base!.url! }],
      };
      const nameless = { ...local, chains: [{ ...ethereum!, url: silent }] };
      const down = {
        ...local,
        chains: [ethereum!, { ...base!, url: Redacted.make("http://127.0.0.1:1") }],
      };
      const [found, unnamed, other] = yield* Effect.all(
        [
          portfolio(settings, [ALICE]).pipe(fresh(settings)),
          portfolio(nameless, ["alice.eth"]).pipe(fresh(nameless)),
          portfolio(down, [ALICE]).pipe(fresh(down)),
        ],
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(
        found.chains.map(({ problem }) => problem),
        [undefined, "Base does not answer.", "OP Mainnet is not where its node is."],
      );
      assert.strictEqual(held(found, 1, ALICE)["USDC"], 2_501_000_000n);
      assert.strictEqual(unnamed.accounts[0]!.problem, "This name cannot be looked up now.");
      assert.strictEqual(other.chains[1]!.problem, "Base does not answer.");
    }),
  );

  it.effect("asks no server that it was not told of, whatever a name says", () =>
    Effect.gen(function* () {
      const elsewhere: Array<string> = [];
      const answer: typeof fetch = async (input, init) => {
        const request = new Request(input, init);
        if (request.url.startsWith("https:")) {
          elsewhere.push(new URL(request.url).host);
          return new Response(null, { status: 404 });
        }
        const { id, method, params } = await request.json();
        if (method === "eth_chainId") return Response.json({ jsonrpc: "2.0", id, result: "0x1" });
        const to = Address.makeUnsafe(params[0].to);
        const urls = ["https://inside.example/{data}", "https://api.coinbase.com/{data}"];
        const lookup = OffchainLookup(to, urls, "0x", "0x12345678", "0x");
        const data = Effect.runSync(Fn.encodeCall(lookup));
        return Response.json({ jsonrpc: "2.0", id, error: { code: 3, message: "reverted", data } });
      };
      const settings = {
        chains: [{ id: 1, url: Redacted.make("http://node.example"), tokens: [] }],
      };
      const found = yield* portfolio(settings, ["kept.elsewhere.eth"]).pipe(
        Effect.provide(ethect(settings)),
        Effect.provideService(FetchHttpClient.Fetch, answer),
      );
      assert.strictEqual(found.accounts[0]!.problem, "This name cannot be looked up now.");
      assert.deepStrictEqual(elsewhere, ["api.coinbase.com"]);
    }),
  );

  it.effect("asks no symbol again for the next visitor", () =>
    Effect.gen(function* () {
      const settings = yield* Local;
      const symbols = (asked: Asked) => Object.values(asked).join().split("95d89b41").length - 1;
      const asked: Asked = {};
      const visit = portfolio(settings, [ALICE]);
      const first = yield* visit.pipe(
        Effect.map(() => symbols(asked)),
        Effect.tap(visit),
        fresh(settings, asked),
      );
      assert.strictEqual(first, 8);
      // The token without one is asked again: it could have one tomorrow.
      assert.strictEqual(symbols(asked), 9);
    }),
  );
});

const mainnet = process.env["MAINNET_RPC_URL"];

describe.skipIf(!mainnet)("Ethereum, as it is", () => {
  it.live("finds a real name, and reads tokens that say their symbol in two ways", () =>
    Effect.gen(function* () {
      const settings = {
        ...defaults,
        chains: [{ ...defaults.chains[0]!, url: Redacted.make(mainnet!) }],
      };
      const found = yield* portfolio(settings, ["vitalik.eth"]).pipe(fresh(settings));
      assert.strictEqual(found.accounts[0]!.address, "0xd8da6bf26964af9d7eed9e03e53415d37aa96045");
      assert.isUndefined(found.chains[0]!.problem);
      assert.deepStrictEqual(found.chains[0]!.silent, []);
    }),
  );
});
