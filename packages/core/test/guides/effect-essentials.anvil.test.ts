import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Address, type Call, Erc20, type Signer, type Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Token } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { printed, programs } from "../harness/page.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly, sendNow, setup } from "../tx/kit.ts";

// The files of `guides/effect-essentials`, taken from the page, with a token at the address of USDC.
// What the page says of them: nothing is asked before `pay` runs, a transfer that the token refuses
// is never sent, and `main.ts` prints the block and the balance.

interface Guide {
  readonly pay: (
    to: Address.Address,
    amount: bigint,
  ) => Effect.Effect<
    string,
    unknown,
    Signer.Signer | Signer.Sender | Call.Reader | Transport.Transport
  >;
}

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");

const page = Effect.gen(function* () {
  const { alice, bob, token } = yield* setup;
  yield* Anvil.setCode(USDC, yield* Eth.getCode(token));
  yield* sendNow(alice, Token(USDC).mint(alice, 1000n));
  const { pay } = yield* programs<Guide>("guides/effect-essentials", ["pay.ts"]);
  return { pay, alice, bob, held: Erc20(USDC).balanceOf(bob) };
});

const methods = (counting: ReturnType<typeof Counting.make>) =>
  counting.requests.map((request) => request.method);

anvil("guides/effect-essentials", (it) => {
  it.effect("main.ts prints what the page says", () =>
    Effect.gen(function* () {
      const { alice, bob, held } = yield* page;
      yield* sendNow(alice, Token(USDC).mint(alice, 4_999_000n));
      const lines = yield* printed("guides/effect-essentials", ["pay.ts", "main.ts"]);
      assert.deepStrictEqual(lines, [`Sent in block ${yield* Eth.blockNumber()}. You had 5000000`]);
      assert.strictEqual(yield* held, 1_000_000n);
      assert.strictEqual(bob, "0x70997970c51812dc3a010c7d01b50e0d17dc79c8");
    }),
  );

  it.effect("a description asks nothing, then a read and a send, in that order", () =>
    Effect.gen(function* () {
      const { pay, bob, held } = yield* page;
      const counting = Counting.make();
      const program = pay(bob, 400n).pipe(counting.provide);
      assert.deepStrictEqual(methods(counting), []);

      const message = yield* program;
      assert.strictEqual(message, `Sent in block ${yield* Eth.blockNumber()}. You had 1000`);
      assert.strictEqual(yield* held, 400n);
      const sent = methods(counting);
      // the address of a key is computed: the balance is the first request
      assert.strictEqual(sent[0], "eth_call");
      assert.isBelow(sent.indexOf("eth_estimateGas"), sent.indexOf("eth_sendRawTransaction"));
      assert.isBelow(
        sent.indexOf("eth_sendRawTransaction"),
        sent.lastIndexOf("eth_getTransactionReceipt"),
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a transfer the token refuses is the message of the handler, and nothing is sent", () =>
    Effect.gen(function* () {
      const { pay, alice, bob, held } = yield* page;
      const before = yield* Eth.getTransactionCount(alice, "pending");
      const counting = Counting.make();
      const message = yield* pay(bob, 2000n).pipe(counting.provide);
      assert.strictEqual(message, "The token refused the transfer");
      // it failed while its gas was estimated
      assert.include(methods(counting), "eth_estimateGas");
      assert.notInclude(methods(counting), "eth_sendRawTransaction");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
      assert.strictEqual(yield* held, 0n);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
