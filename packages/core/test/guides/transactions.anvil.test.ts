import { assert } from "@effect/vitest";
import { Effect, Logger } from "effect";
import {
  Address,
  type Amount,
  type Call,
  Erc20,
  Erc4626,
  type Hash,
  Signer,
  type Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth, type Receipt } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { programs } from "../harness/page.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly, sendNow, setup } from "../tx/kit.ts";

// The files of `guides/transactions`, taken from the page, with a token at the address of USDC. And
// the requests its picture shows, which no type holds.

type Sends<A, E> = Effect.Effect<
  A,
  E,
  Signer.Signer | Signer.Sender | Call.Reader | Transport.Transport
>;

interface Guide {
  readonly pay: (
    to: Address.Address,
    typed: string,
  ) => Sends<Hash.Hash, Tx.Failure<never> | Amount.Error>;
  readonly agreed: (
    to: Address.Address,
    amount: bigint,
    ask: (question: string) => Effect.Effect<boolean, never, Transport.Transport>,
  ) => Sends<Hash.Hash | "no", unknown>;
  readonly quick: (
    to: Address.Address,
    amount: bigint,
  ) => Sends<ReadonlyArray<Receipt.Receipt>, unknown>;
}

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const UNIT = 10n ** 18n;

const page = Effect.gen(function* () {
  const { alice, bob, token } = yield* setup;
  yield* Anvil.setCode(USDC, yield* Eth.getCode(token));
  yield* sendNow(alice, Token(USDC).mint(alice, 10n * UNIT));
  const guide = yield* programs<Guide>("guides/transactions", [
    "usdc.ts",
    "pay.ts",
    "agreed.ts",
    "submit.ts",
  ]);
  return { ...guide, alice, bob, held: Erc20(USDC).balanceOf(bob) };
});

anvil("guides/transactions", (it) => {
  it.effect("pay.ts: the amount a person typed, in a block once it returns", () =>
    Effect.gen(function* () {
      const { pay, bob, held } = yield* page;
      const hash = yield* pay(bob, "1.5");
      assert.strictEqual(yield* held, (3n * UNIT) / 2n);
      assert.strictEqual((yield* Eth.getTransactionReceipt(hash))?.status, "success");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("what the token or the user refuses is a failure, and nothing is sent", () =>
    Effect.gen(function* () {
      const { pay, alice, bob } = yield* page;
      const before = yield* Eth.getTransactionCount(alice, "pending");
      const reverted = yield* Effect.flip(pay(bob, "11"));
      assert.strictEqual(reverted._tag, "TxReverted");

      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        approve: () => Effect.succeed(false),
      });
      const refused = yield* pay(bob, "1").pipe(
        Effect.provide(Signer.wallet(wallet.provider)),
        Effect.flip,
      );
      assert.strictEqual(refused._tag, "SignerRejected");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("agreed.ts: what the person agreed to is held, though gas got dearer meanwhile", () =>
    Effect.gen(function* () {
      const { agreed, alice, bob, held } = yield* page;
      const asked: Array<string> = [];
      const answer = (yes: boolean) => (question: string) =>
        Effect.sync(() => asked.push(question)).pipe(Effect.as(yes));
      assert.strictEqual(yield* agreed(bob, UNIT, answer(false)), "no");
      assert.strictEqual(yield* held, 0n);
      yield* agreed(bob, UNIT, answer(true));
      assert.strictEqual(yield* held, UNIT);
      assert.match(asked[1]!, /^Pay 0\.\d+ ether of fees at the most\?$/);

      const before = yield* Eth.getTransactionCount(alice, "pending");
      const dearer = () =>
        Effect.gen(function* () {
          yield* Anvil.setNextBlockBaseFeePerGas(1_000n * 10n ** 9n);
          yield* Anvil.mine();
          return true;
        }).pipe(Effect.orDie);
      const refused = yield* Effect.flip(agreed(bob, UNIT, dearer));
      assert.isTrue(refused instanceof Signer.Error && refused.reason._tag === "FeeTooHigh");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("submit.ts: what was sent is logged, as text, before it is waited for", () =>
    Effect.gen(function* () {
      const { quick, bob, held } = yield* page;
      const lines: Array<unknown> = [];
      const logger = Logger.make<unknown, void>(({ message }) => void lines.push(message));
      const [receipt] = yield* quick(bob, UNIT).pipe(Effect.provide(Logger.layer([logger])));
      assert.strictEqual(yield* held, UNIT);
      assert.include(String(lines[0]), receipt!.transactionHash);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("an approval and a deposit with a key: the requests of the picture, in order", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const counting = Counting.make();
      const receipts = yield* Tx.send([
        Erc20(token).approve(vault, 40n),
        Erc4626(vault).deposit(40n, alice),
      ]).pipe(counting.provide);
      const methods = counting.requests.map((request) => request.method);
      assert.deepStrictEqual(methods.slice(0, 8), [
        "eth_chainId",
        "eth_getCode",
        "eth_getBlockByNumber",
        "eth_simulateV1",
        "eth_getTransactionCount",
        "eth_maxPriorityFeePerGas",
        "eth_sendRawTransaction",
        "eth_sendRawTransaction",
      ]);
      // Then the wait, which asks for both receipts first. A node that has not mined the second
      // one yet is asked more, at the next block: only the two are held here, whatever its pace.
      const waiting = counting.requests.slice(8, 10);
      assert.deepStrictEqual(
        waiting.map((request) => request.method),
        ["eth_getTransactionReceipt", "eth_getTransactionReceipt"],
      );
      assert.sameMembers(
        waiting.map((request) => (request.params as ReadonlyArray<unknown>)[0]),
        receipts.map((receipt) => receipt.transactionHash),
      );
    }).pipe(Effect.provide(Alice), quickly),
  );
});
