import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, Call, Erc20, Signer, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly, setup } from "../tx/kit.ts";

// The programs of `guides/effect-essentials`, run as the page has them. Only what surrounds
// them differs: the node is the one of the harness, the key is anvil's first, and the token
// is the fixture, of which the first account holds a thousand.

// --- the page ---------------------------------------------------------------------------------

/** `pay.ts`. The page writes the token and the recipient as constants: here they are given. */
const payment = (USDC: Address.Address, TO: Address.Address) => {
  // 1. A description: calling `pay` sends nothing.
  const pay = (amount: bigint) =>
    Effect.gen(function* () {
      // 2. `yield*` is `await`: a read, then a send.
      const balance = yield* Call.read({ to: USDC, data: Erc20.balanceOf(yield* Signer.address) });
      const receipt = yield* Tx.send({ to: USDC, data: Erc20.transfer(TO, amount) });
      return `Sent in block ${receipt.blockNumber}. You had ${balance}`;
    }).pipe(
      // 3. A failure is a value, caught by its tag.
      Effect.catchTag("TxReverted", () => Effect.succeed("The token refused the transfer")),
    );

  return pay;
};

/** "A program is a description". */
const richer = (token: Address.Address, a: Address.Address, b: Address.Address) => {
  // A description of a read: it can run once, twice, or never.
  const read = Call.read({ to: token, data: Erc20.balanceOf(a) });
  return Effect.gen(function* () {
    // `first` is a bigint, and not an Effect. The steps run in order.
    const first = yield* read;
    const second = yield* Call.read({ to: token, data: Erc20.balanceOf(b) });
    return first > second ? a : b;
  });
};

/** "A failure is in the type". */
const pay = (token: Address.Address, to: Address.Address, amount: bigint) =>
  Tx.send({ to: token, data: Erc20.transfer(to, amount) }).pipe(
    Effect.map((receipt) => `Sent in block ${receipt.blockNumber}`),
    // one failure, by its tag
    Effect.catchTag("TxReverted", () => Effect.succeed("The token refused the transfer")),
    // several at once
    Effect.catchTags({
      SignerRejected: () => Effect.succeed("You refused in the wallet"),
      TransportError: () => Effect.succeed("The node did not answer"),
    }),
  );

// --- what surrounds it ------------------------------------------------------------------------

const methods = (counting: ReturnType<typeof Counting.make>) =>
  counting.requests.map((request) => request.method);

const balanceOf = (token: Address.Address, owner: Address.Address) =>
  Call.read({ to: token, data: Erc20.balanceOf(owner) });

anvil("guides/effect-essentials", (it) => {
  it.effect("pay.ts: a description sends nothing, then a read and a send, in that order", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const counting = Counting.make();
      // 1. Built, and not run: nothing was asked of the node.
      const program = payment(token, bob)(400n).pipe(counting.provide);
      assert.deepStrictEqual(methods(counting), []);

      const message = yield* program;
      assert.strictEqual(message, `Sent in block ${yield* Eth.blockNumber()}. You had 1000`);
      assert.strictEqual(yield* balanceOf(token, bob), 400n);
      assert.strictEqual(yield* balanceOf(token, alice), 600n);
      // The read is the first request, the send comes after it, and the receipt last.
      const sent = methods(counting);
      assert.strictEqual(sent[0], "eth_call");
      assert.isBelow(sent.indexOf("eth_estimateGas"), sent.indexOf("eth_sendRawTransaction"));
      assert.isBelow(
        sent.indexOf("eth_sendRawTransaction"),
        sent.lastIndexOf("eth_getTransactionReceipt"),
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the address of a key is computed: no request", () =>
    Effect.gen(function* () {
      const { alice } = yield* setup;
      const counting = Counting.make();
      assert.strictEqual(yield* Signer.address.pipe(counting.provide), alice);
      assert.deepStrictEqual(methods(counting), []);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("a transfer the token refuses is the message of the handler, and nothing is sent", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const before = yield* Eth.getTransactionCount(alice, "pending");
      const counting = Counting.make();
      const message = yield* payment(token, bob)(2000n).pipe(counting.provide);
      assert.strictEqual(message, "The token refused the transfer");
      // it failed while its gas was estimated
      assert.include(methods(counting), "eth_estimateGas");
      assert.notInclude(methods(counting), "eth_sendRawTransaction");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
      assert.strictEqual(yield* balanceOf(token, bob), 0n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a description of a read runs as often as it is yielded", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const counting = Counting.make();
      const program = richer(token, alice, bob);
      assert.strictEqual(yield* program.pipe(counting.provide), alice);
      // the two steps ran in order: two reads
      assert.deepStrictEqual(methods(counting), ["eth_call", "eth_call"]);
      // the same description, run again
      assert.strictEqual(yield* richer(token, bob, alice), alice);
      assert.strictEqual(yield* program, alice);
    }),
  );

  it.effect("a failure handled by its tag is a message, and a send that passes is its block", () =>
    Effect.gen(function* () {
      const { bob, token } = yield* setup;
      assert.strictEqual(yield* pay(token, bob, 2000n), "The token refused the transfer");
      assert.strictEqual(yield* pay(token, bob, 1n), `Sent in block ${yield* Eth.blockNumber()}`);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
