import { assert } from "@effect/vitest";
import { Effect } from "effect";
import {
  type Address,
  Amount,
  type Call,
  Erc20,
  Erc4626,
  type Signer,
  type Transport,
  type Tx,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { programs } from "../harness/page.ts";
import { Alice } from "../signer/local/kit.ts";
import { CAP, quickly, setup } from "../tx/kit.ts";

// The files of `guides/simulation`, taken from the page, over the token and the vault of the
// fixtures. That vault gives one share per unit, takes `CAP` at most, and has an error of its own.

type Calls = ReadonlyArray<Call.Call<unknown, unknown>>;

interface Guide {
  readonly deposit: (amount: bigint, me: Address.Address) => Calls;
  readonly quote: (
    amount: bigint,
    me: Address.Address,
  ) => Effect.Effect<string, Tx.Failure<unknown>, Transport.Transport>;
  readonly moves: (
    calls: Calls,
    me: Address.Address,
  ) => Effect.Effect<ReadonlyArray<string>, Tx.Failure<unknown>, Transport.Transport>;
  readonly send: (
    amount: bigint,
  ) => Effect.Effect<
    string,
    Tx.Failure<unknown>,
    Signer.Signer | Signer.Sender | Transport.Transport
  >;
}

const FILES = ["deposit.ts", "quote.ts", "moves.ts", "send.ts"];

const page = Effect.gen(function* () {
  const { alice, bob, token, vault } = yield* setup;
  const guide = yield* programs<Guide>("guides/simulation", FILES, undefined, {}, (code) =>
    code
      .replace(/0xA0b8\w{36}/, token)
      .replace(/0xBEEF\w{36}/, vault)
      .replace("AllCapsReached()", "ERC4626ExceededMaxDeposit(address a, uint256 b, uint256 c)")
      .replace("AllCapsReached", "ERC4626ExceededMaxDeposit"),
  );
  return { ...guide, alice, bob, token, vault };
});

anvil("guides/simulation", (it) => {
  it.effect("quote.ts: the shares, with the approval run first, and nothing is written", () =>
    Effect.gen(function* () {
      const { quote, alice, token, vault } = yield* page;
      const counting = Counting.make();
      assert.strictEqual(
        yield* quote(40n, alice).pipe(counting.provide),
        Amount.format(40n, 18, { digits: 2 }),
      );
      // the first path of the picture, and no signer in context
      assert.deepStrictEqual(
        counting.requests.map((request) => request.method),
        ["eth_getCode", "eth_call"],
      );
      assert.strictEqual(yield* Erc20(token).allowance(alice, vault), 0n);
    }),
  );

  it.effect("moves.ts: a line for each token, for each approval that is left, and for ether", () =>
    Effect.gen(function* () {
      const { moves, deposit, alice, bob, token, vault } = yield* page;
      const share = yield* Erc4626(vault).symbol();
      const forty = Amount.format(40n, 18);
      assert.deepStrictEqual(yield* moves(deposit(40n, alice), alice), [
        `-${forty} TEST (${token})`,
        `${forty} ${share} (${vault})`,
      ]);
      const left = [{ to: bob, value: Amount.ether }, Erc20(token).approve(bob, 5n)];
      assert.deepStrictEqual(yield* moves(left, alice), [
        "-1 ETH",
        `${bob} may take your TEST (${token})`,
      ]);
    }),
  );

  it.effect("a deposit that would fail says which call, and why", () =>
    Effect.gen(function* () {
      const { quote, moves, deposit, bob } = yield* page;
      const failures = [
        yield* Effect.flip(quote(40n, bob)), // holds no token
        yield* Effect.flip(moves(deposit(40n, bob), bob)),
      ];
      for (const failure of failures) {
        assert.strictEqual(failure._tag, "TxReverted");
        assert.match(failure.message, /^The second call, deposit\(40, 0x\w+\) at 0x\w+, reverted/);
      }
    }),
  );

  it.effect("send.ts: the calls that passed are sent, and those that would revert are not", () =>
    Effect.gen(function* () {
      const { send, alice, token, vault } = yield* page;
      const before = yield* Eth.getTransactionCount(alice, "pending");
      assert.strictEqual(yield* send(CAP + 1n), "This vault is full");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
      assert.strictEqual(yield* Erc20(token).allowance(alice, vault), 0n);

      assert.strictEqual(yield* send(40n), "Deposited");
      assert.strictEqual(yield* Erc4626(vault).balanceOf(alice), 40n);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
