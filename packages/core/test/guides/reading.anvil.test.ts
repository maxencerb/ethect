import { assert } from "@effect/vitest";
import { Effect, Result } from "effect";
import { type Address, Call, Erc20 } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { holders, send } from "../call/onAnvil.ts";
import { Probe, Token } from "../contract/definitions.ts";
import * as CompiledProbe from "../fixtures/contracts/Probe.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";

// The program of `guides/reading`, run as the page has it. Only what surrounds it differs: the
// node is the one of the harness, the twenty tokens are the fixture deployed twenty times, and
// Multicall3 is put where a real chain has it.

// --- the page ---------------------------------------------------------------------------------

const portfolio = (tokens: ReadonlyArray<Address.Address>, user: Address.Address) =>
  Effect.gen(function* () {
    // One list: the number of the block, then one read per token.
    const [block, ...balances] = yield* Call.all([
      Call.blockNumber,
      ...tokens.map((token) => ({ to: token, data: Erc20.balanceOf(user) })),
    ]);
    return { block, balances };
  });

// "One request, one block"
const position = (token: Address.Address, user: Address.Address) =>
  Call.all({
    symbol: { to: token, data: Erc20.symbol() }, // string
    tokens: { to: token, data: Erc20.balanceOf(user) }, // bigint
    ether: Call.balance(user), // bigint, in wei
    time: Call.timestamp, // bigint, in seconds
  });

// "Reads you did not group"
// One request: the twenty reads are issued together.
const together = (tokens: ReadonlyArray<Address.Address>, user: Address.Address) =>
  Effect.forEach(tokens, (token) => Call.read({ to: token, data: Erc20.balanceOf(user) }), {
    concurrency: "unbounded",
  });

// Two requests: the second read is issued when the first has answered.
const inARow = (a: Address.Address, b: Address.Address, user: Address.Address) =>
  Effect.gen(function* () {
    const first = yield* Call.read({ to: a, data: Erc20.balanceOf(user) });
    const second = yield* Call.read({ to: b, data: Erc20.balanceOf(user) });
    return [first, second];
  });

// "When one read fails"
// A list anyone can add to: one address may be no token at all.
const listed = (tokens: ReadonlyArray<Address.Address>, user: Address.Address) =>
  Call.all(
    tokens.map((token) => ({ to: token, data: Erc20.balanceOf(user) })),
    { mode: "result" },
  ).pipe(
    // `undefined` for the reads that failed, a balance for the others
    Effect.map((outcomes) => outcomes.map((outcome) => Result.getOrUndefined(outcome))),
  );

// --- what surrounds it ------------------------------------------------------------------------

const user = holders[0]!;

/** Twenty tokens, of which the user holds one unit of the first, two of the second, and so on. */
const twenty = Effect.gen(function* () {
  yield* AnvilNode.placeMulticall3();
  const tokens: Array<Address.Address> = [];
  for (let index = 0; index < 20; index++) {
    const token = yield* deploy(CompiledToken);
    yield* send({ to: token, data: Token.mint(user, BigInt(index + 1)) });
    tokens.push(token);
  }
  return tokens;
});

const methods = (counting: ReturnType<typeof Counting.make>) =>
  counting.requests.map((request) => request.method);

anvil("guides/reading", (it) => {
  it.effect("twenty balances and their block: one eth_call", () =>
    Effect.gen(function* () {
      const tokens = yield* twenty;
      const counting = Counting.make();
      yield* Effect.gen(function* () {
        const { block, balances } = yield* portfolio(tokens, user);
        assert.strictEqual(block, yield* Eth.blockNumber());
        assert.deepStrictEqual(
          balances,
          tokens.map((_, index) => BigInt(index + 1)),
        );
        // Beside the first group of a node, once: whether its chain is ArbOS.
        assert.sameMembers(methods(counting), ["eth_call", "eth_getCode", "eth_blockNumber"]);
        const asked = counting.requests.length;
        yield* portfolio(tokens, user);
        assert.deepStrictEqual(methods(counting).slice(asked), ["eth_call"]);
      }).pipe(counting.provide);
    }),
  );

  it.effect("a record of calls and of values of the chain: one request, one block", () =>
    Effect.gen(function* () {
      const [token] = yield* twenty;
      const head = (yield* Eth.getBlockByNumber("latest", false))!;
      const counting = Counting.make();
      const read = yield* position(token!, user).pipe(counting.provide);
      assert.deepStrictEqual(read, {
        symbol: "TEST",
        tokens: 1n,
        ether: 0n,
        time: head.timestamp,
      });
      assert.deepStrictEqual(methods(counting), ["eth_call"]);
      // a value of the chain is a call: read alone too
      assert.strictEqual(yield* Call.read(Call.blockNumber), yield* Eth.blockNumber());
    }),
  );

  it.effect("reads issued together merge, reads in a row do not", () =>
    Effect.gen(function* () {
      const tokens = yield* twenty;
      const merged = Counting.make();
      assert.lengthOf(yield* together(tokens, user).pipe(merged.provide), 20);
      assert.deepStrictEqual(methods(merged), ["eth_call"]);
      const row = Counting.make();
      assert.deepStrictEqual(yield* inARow(tokens[0]!, tokens[1]!, user).pipe(row.provide), [
        1n,
        2n,
      ]);
      assert.deepStrictEqual(methods(row), ["eth_call", "eth_call"]);
    }),
  );

  it.effect("inside a multicall the sender is Multicall3, and `from` sends a read alone", () =>
    Effect.gen(function* () {
      const [token] = yield* twenty;
      const probe = yield* deploy(CompiledProbe);
      const who = { to: probe, data: Probe.who() };
      const balance = { to: token!, data: Erc20.balanceOf(user) };
      const merged = Counting.make();
      const [seen] = yield* Call.all([who, balance]).pipe(merged.provide);
      assert.strictEqual(seen.sender, "0xca11bde05977b3631167028862be2a173976ca11");
      assert.deepStrictEqual(methods(merged), ["eth_call"]);
      // A view that depends on who asks takes `from`: it leaves alone, the others still merge.
      const alone = Counting.make();
      const [asUser] = yield* Effect.all(
        [
          Call.read(who, { from: user }),
          Call.read(balance),
          Call.read({ to: token!, data: Erc20.balanceOf(holders[1]!) }),
        ],
        { concurrency: "unbounded" },
      ).pipe(alone.provide);
      assert.strictEqual(asUser.sender, user);
      assert.deepStrictEqual(methods(alone), ["eth_call", "eth_call"]);
    }),
  );

  it.effect('with `mode: "result"`, a read that fails fails nothing else', () =>
    Effect.gen(function* () {
      const tokens = yield* twenty;
      // The third address holds no code: it is no token.
      const list = [tokens[0]!, tokens[1]!, holders[9]!];
      const counting = Counting.make();
      assert.deepStrictEqual(yield* listed(list, user).pipe(counting.provide), [1n, 2n, undefined]);
      assert.deepStrictEqual(methods(counting), ["eth_call"]);
      // Without it, the first failure fails the whole.
      const failure = yield* Effect.flip(
        Call.all(list.map((token) => ({ to: token, data: Erc20.balanceOf(user) }))),
      );
      assert.strictEqual(failure._tag, "AbiError");
      // Reads that merged on their own each fail alone.
      const each = yield* Effect.forEach(
        list,
        (token) => Effect.result(Call.read({ to: token, data: Erc20.balanceOf(user) })),
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(
        each.map((outcome) => Result.getOrUndefined(outcome)),
        [1n, 2n, undefined],
      );
    }),
  );
});
