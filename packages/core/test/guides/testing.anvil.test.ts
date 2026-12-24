import { NodeServices } from "@effect/platform-node";
import { assert, it, layer } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { anvil } from "../../src/chains.ts";
import {
  Abi,
  type Address,
  Block,
  Contract,
  Eip1193,
  Erc20,
  type Hex,
  Signer,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode, MockProvider, TestSigner, TestWallet } from "../../src/testing.ts";
import * as NftCode from "../fixtures/contracts/Nft.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";

// The test file of `guides/testing`, as the page has it: the layers are the page's own, not
// those of this repo's harness. Only the imports differ, and the token, which is the fixture
// one of `contracts/test/`.

// What is tested: a payment. It names no wallet and no node.
const pay = (to: Address.Address) =>
  Tx.send({ to, value: 1n }).pipe(
    Effect.as("paid" as const),
    Effect.catchTag("SignerRejected", () => Effect.succeed("refused" as const)),
  );

// A fresh anvil, and an HTTP transport that reaches it wherever it listens. Each test keeps
// its own answers: a node made for one test is not the node of the next.
const Node = AnvilNode.layer().pipe(Layer.provide(NodeServices.layer));
const Http = Layer.unwrap(
  Effect.map(AnvilNode.AnvilNode, (node) =>
    Transport.layer(anvil.pipe(Transport.http(node.httpUrl))),
  ),
);
const Chain = Layer.provideMerge(Http, Node).pipe(Layer.provide(FetchHttpClient.layer));

layer(Chain, { buildPerTest: true, excludeTestServices: true })(
  "guides/testing: a payment",
  (it) => {
    it.effect("is sent when the user approves", () =>
      Effect.gen(function* () {
        const [alice, bob] = yield* Eth.accounts();
        const wallet = yield* TestWallet.make({ accounts: [alice!] });
        const outcome = yield* pay(bob!).pipe(Effect.provide(Signer.wallet(wallet.provider)));
        assert.strictEqual(outcome, "paid");
        assert.strictEqual(yield* Eth.getBalance(bob!, "latest"), 10n ** 22n + 1n);
      }),
    );

    it.effect("is not sent when the user refuses", () =>
      Effect.gen(function* () {
        const [alice, bob] = yield* Eth.accounts();
        const wallet = yield* TestWallet.make({
          accounts: [alice!],
          approve: () => Effect.succeed(false),
        });
        const outcome = yield* pay(bob!).pipe(Effect.provide(Signer.wallet(wallet.provider)));
        assert.strictEqual(outcome, "refused");
        assert.strictEqual(yield* Eth.getTransactionCount(alice!, "pending"), 0);
      }),
    );
  },
);

// --- Wallets as they are -------------------------------------------------------------

// What the button does: plan, then a signature and a wait for each step.
const split = (friends: ReadonlyArray<Address.Address>) =>
  Effect.gen(function* () {
    const calls = friends.map((to) => ({ to, value: 1n }));
    for (const step of yield* Tx.plan(calls)) {
      yield* Tx.wait(yield* Tx.submit(step)); // the wallet prompts at the submit
    }
  });

layer(Chain, { buildPerTest: true, excludeTestServices: true })(
  "guides/testing: the split button",
  (it) => {
    it.effect("works with each wallet", () =>
      Effect.gen(function* () {
        for (const like of Object.values(TestWallet.profiles)) {
          const [alice, bob, carol] = yield* Eth.accounts();
          const wallet = yield* TestWallet.make({ accounts: [alice!], like });
          const before = yield* Eth.getBalance(carol!, "latest");
          yield* split([bob!, carol!]).pipe(Effect.provide(Signer.wallet(wallet.provider)));
          assert.strictEqual(yield* Eth.getBalance(carol!, "latest"), before + 1n);
        }
      }),
    );

    it.effect("works with an Ambire that is locked", () =>
      Effect.gen(function* () {
        const [alice, bob, carol] = yield* Eth.accounts();
        const wallet = yield* TestWallet.make({
          accounts: [alice!],
          like: TestWallet.profiles.ambire,
          silent: ["wallet_getCapabilities"], // it waits for a password nobody types
        });
        const signer = Signer.wallet(wallet.provider, { capabilitiesRequestTimeout: "1 second" });
        // no answer within 1 s: one signature per payment
        yield* split([bob!, carol!]).pipe(Effect.provide(signer));
        assert.strictEqual(yield* Eth.getBalance(carol!, "latest"), 10n ** 22n + 1n);
        // it was asked, and is still waiting for the password
        const asked = (yield* wallet.requests).map((request) => request.method);
        assert.include(asked, "wallet_getCapabilities");
        assert.notInclude(asked, "wallet_sendCalls");
      }),
    );
  },
);

// --- A contract of your own on the test chain --------------------------------------

/** Deploys a contract from its creation code, and gives its address. */
const deploy = (creation: Hex.Hex) =>
  Effect.map(Tx.send({ data: creation }), (receipt) => receipt.contractAddress!);

// ERC-20 is built in. This adds what the token of the test has more: anyone mints.
const Token = Contract.extend(Erc20, Abi.parse(["function mint(address to, uint256 value)"]));

/** In a test: a token of its own on the test's chain, with five units for `owner`. */
const staged = (creation: Hex.Hex, owner: Address.Address) =>
  Effect.gen(function* () {
    const token = yield* deploy(creation);
    yield* Token(token).mint(owner, 5n).pipe(Tx.send);
    return token; // its address: `Token.balanceOf(owner)` read there is 5n
  }).pipe(Effect.provide(TestSigner.layer({ unattended: true })));

/** A payment, then a reorg that takes it back. Gives what the node says of it afterwards. */
const takenBack = (to: Address.Address) =>
  Effect.gen(function* () {
    const receipt = yield* Tx.send({ to, value: 1n });
    yield* AnvilNode.reorg(1); // the last block is replaced by an empty one
    return yield* Eth.getTransactionReceipt(receipt.transactionHash); // null
  });

layer(Chain, { buildPerTest: true, excludeTestServices: true })(
  "guides/testing: the chain",
  (it) => {
    it.effect(
      "a contract of your own is deployed from its creation code, written to and read",
      () =>
        Effect.gen(function* () {
          const [alice, bob] = yield* Eth.accounts();
          const token = yield* staged(TokenCode.creation, alice!);
          const balanceOf = (owner: Address.Address) => Token(token).balanceOf(owner);
          assert.strictEqual(yield* balanceOf(alice!), 5n);
          assert.strictEqual(yield* balanceOf(bob!), 0n);
        }),
    );

    it.effect("state is staged with the Anvil namespace: an account the node has no key for", () =>
      Effect.gen(function* () {
        const [alice] = yield* Eth.accounts();
        const whale = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045" as Address.Address;
        yield* Anvil.setBalance(whale, 10n ** 18n);
        yield* Anvil.impersonateAccount(whale);
        const receipt = yield* Tx.send({ to: alice!, value: 1n }, { from: whale }).pipe(
          Effect.provide(TestSigner.layer({ accounts: [whale], unattended: true })),
        );
        assert.strictEqual(receipt.from, whale);
      }),
    );

    it.effect("a reorg takes a payment back: its receipt is gone, and the block is another", () =>
      Effect.gen(function* () {
        const [, bob] = yield* Eth.accounts();
        const receipt = yield* Tx.send({ to: bob!, value: 1n }).pipe(
          Effect.provide(TestSigner.layer({ unattended: true })),
        );
        assert.strictEqual(yield* Eth.getBalance(bob!, "latest"), 10n ** 22n + 1n);

        yield* AnvilNode.reorg(1); // the last block is replaced by an empty one

        const block = yield* Eth.getBlockByNumber(receipt.blockNumber, false);
        assert.notStrictEqual(block?.hash, receipt.blockHash);
        assert.isNull(yield* Eth.getTransactionReceipt(receipt.transactionHash));
        assert.strictEqual(yield* Eth.getBalance(bob!, "latest"), 10n ** 22n);

        // `reorg.ts`, as the page has it: the payment, the reorg, and what the node says after
        const after = yield* takenBack(bob!).pipe(
          Effect.provide(TestSigner.layer({ unattended: true })),
        );
        assert.isNull(after);
        assert.strictEqual(yield* Eth.getBalance(bob!, "latest"), 10n ** 22n);
      }),
    );
  },
);

// --- What a test keeps ----------------------------------------------------------

/** Deploys a contract from the first account of a fresh node: at the address a test before got. */
const first = (creation: Hex.Hex) =>
  deploy(creation).pipe(Effect.provide(TestSigner.layer({ unattended: true })));

// In order: the second test deploys another contract at the address the first one used.
layer(Chain, { buildPerTest: true, excludeTestServices: true })(
  "guides/testing: what a test keeps",
  (it) => {
    let address: Address.Address | undefined;
    it.effect("a token is read, and its symbol is kept for good", () =>
      Effect.gen(function* () {
        address = yield* first(TokenCode.creation);
        assert.strictEqual(yield* Erc20(address).symbol(), "TEST");
      }),
    );
    it.effect("another contract at that address, on the next anvil, reads its own", () =>
      Effect.gen(function* () {
        const nft = yield* first(NftCode.creation);
        // on the same address only when the test before ran: its anvil is gone
        if (address !== undefined) assert.strictEqual(nft, address);
        assert.strictEqual(yield* Erc20(nft).symbol(), "TNFT");
      }),
    );
  },
);

layer(Chain, { buildPerTest: true, excludeTestServices: true })("guides/testing: blocks", (it) => {
  it.effect("a test that mines its own blocks asks for them often", () =>
    Effect.gen(function* () {
      const [, bob] = yield* Eth.accounts();
      yield* Anvil.setAutomine(false);
      const pending = yield* Tx.submit({ to: bob!, value: 1n });
      const waiting = yield* Effect.forkChild(Tx.wait(pending));
      yield* Anvil.mine(1);
      const [receipt] = yield* Fiber.join(waiting);
      assert.strictEqual(receipt?.status, "success");
    }).pipe(
      Effect.provide(TestSigner.layer({ unattended: true })),
      Effect.provideService(Block.Interval, "10 millis"),
    ),
  );
});

// --- Under a test clock ------------------------------------------------------------

it.effect("guides/testing: under a test clock, a read waits for no clock", () =>
  Effect.gen(function* () {
    // A node that is no process: a provider that answers what it is told.
    const provider = MockProvider.make([
      MockProvider.handler(Eth.chainId, () => Effect.succeed(1)),
      MockProvider.handler(Eth.call, () => Effect.succeed(`0x${"0".repeat(63)}7` as Hex.Hex)),
    ]);
    const token = `0x${"11".repeat(20)}` as Address.Address;
    const balance = yield* Token(token)
      .balanceOf(`0x${"22".repeat(20)}` as Address.Address)
      .pipe(
        // the provider as the transport, and the reader that batches: the one layer gives both
        Effect.provide(Eip1193.layer(provider)),
      );
    assert.strictEqual(balance, 7n);
  }),
);
