import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { type Address, type Call, Hex, Signer, Transport } from "../../../src/index.ts";
import { Eth } from "../../../src/rpc.ts";
import { TestWallet } from "../../../src/testing.ts";
import * as fixtures from "../../crypto/typedData.fixtures.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Chain from "../../harness/chain.ts";

// `reference/signer/wallet`. Its two examples that send nothing run as the page has them: the
// wallet beside a node, and signing without sending. Its examples that send use `Tx`, and
// run as the page has them in `test/tx/reference.signer.anvil.test.ts`: here, what they ask
// of the wallet is driven through the `Signer` service itself. The wallet is a `TestWallet`
// over the node of the harness.

/** The layer of the page: the signer, beside a transport that stays the node. */
const Dapp = Layer.unwrap(
  Effect.gen(function* () {
    const [alice] = yield* Eth.accounts();
    const wallet = yield* TestWallet.make({ accounts: [alice!] });
    return Signer.wallet(wallet.provider);
  }),
);

const pay = (to: Address.Address, value: bigint) =>
  Effect.gen(function* () {
    const signer = yield* Signer.Sender;
    const pending = yield* signer.submit({
      calls: [{ to, data: "0x", value }],
      atomic: false,
      from: yield* Signer.address,
      chainId: yield* Transport.chainId, // the chain of your node
      fields: { gas: 21_000n }, // optional: what you set is not left to the wallet
    });
    // { _tag: "Transactions", hashes: [hash], from, chainId }
    return pending;
  }).pipe(
    // the user said no: nothing was sent
    Effect.catchTag("SignerRejected", () => Effect.succeed(undefined)),
  );

const together = (calls: ReadonlyArray<Call.Encoded>, id?: string) =>
  Effect.gen(function* () {
    const signer = yield* Signer.Sender;
    const from = yield* Signer.address;
    const pending = yield* signer.submit({
      calls,
      atomic: true,
      from,
      chainId: yield* Transport.chainId,
      ...(id === undefined ? {} : { id }), // yours, to ask about the batch after a reload
    });
    // { _tag: "Handle", kind: "eip5792", id, from, chainId }
    return pending._tag === "Handle" ? yield* signer.status(pending) : undefined;
    // { _tag: "pending" }, then { _tag: "included", hashes } once it is in a block
  });

const sponsored = (call: Call.Encoded, url: string) =>
  Effect.gen(function* () {
    const signer = yield* Signer.Sender;
    return yield* signer.submit({
      calls: [call],
      atomic: true,
      from: yield* Signer.address,
      chainId: yield* Transport.chainId,
      // with `optional`, a wallet that cannot sponsor still sends
      capabilities: { paymasterService: { url, optional: true } },
    });
  });

const proof = (typedData: Signer.TypedData) =>
  Effect.gen(function* () {
    const signer = yield* Signer.Signer;
    const me = yield* Signer.address;
    // the bytes of the message: the wallet shows them as text when they are text
    const signIn = yield* signer.signMessage(me, Hex.fromUtf8("Sign in to Example"));
    // typed data goes to the wallet as JSON, every bigint in decimal
    const signature = yield* signer.signTypedData(me, typedData);
    return { signIn, signature };
  });

anvil("reference: Signer.wallet", (it) => {
  it.effect("the wallet signs and the node reads", () =>
    Effect.gen(function* () {
      const [alice] = yield* Eth.accounts();
      const program = Effect.gen(function* () {
        const me = yield* Signer.address; // asked of the wallet
        const balance = yield* Eth.getBalance(me, "latest"); // asked of the node
        return { me, balance };
      });
      assert.deepStrictEqual(yield* program.pipe(Effect.provide(Dapp)), {
        me: alice,
        balance: 10n ** 22n,
      });
    }),
  );

  it.effect("one call is a transaction", () =>
    Effect.gen(function* () {
      const [alice, bob] = yield* Eth.accounts();
      const pending = yield* pay(bob!, 1n).pipe(Effect.provide(Dapp));
      assert.strictEqual(pending?._tag, "Transactions");
      const [hash] = pending?._tag === "Transactions" ? pending.hashes : [];
      const receipt = yield* Chain.mined(hash!);
      assert.strictEqual(receipt.from, alice);
      assert.strictEqual(receipt.gasUsed, 21_000n);
      assert.strictEqual((yield* Eth.getTransactionByHash(hash!))?.gas, 21_000n);
    }),
  );

  it.effect("several calls are one batch, with a handle the wallet follows", () =>
    Effect.gen(function* () {
      const [, bob, carol] = yield* Eth.accounts();
      yield* Chain.automine(false);
      const calls = [bob!, carol!].map((to) => ({ to, data: "0x" as Hex.Hex, value: 1n }));
      const both = Effect.gen(function* () {
        const first = yield* together(calls, "0xfeed");
        yield* Chain.mine();
        // the same id again is the same batch: nothing more is sent
        return [first, yield* together(calls, "0xfeed")];
      });
      const [pending, included] = yield* both.pipe(Effect.provide(Dapp));
      assert.deepStrictEqual(pending, { _tag: "pending" });
      assert.strictEqual(included?._tag, "included");
      assert.strictEqual(yield* Eth.getBalance(carol!, "latest"), 10n ** 22n + 1n);
    }),
  );

  it.effect("an optional capability does not stop a wallet that lacks it", () =>
    Effect.gen(function* () {
      const [, bob] = yield* Eth.accounts();
      const call = { to: bob!, data: "0x" as Hex.Hex, value: 1n };
      const pending = yield* sponsored(call, "https://paymaster.example").pipe(
        Effect.provide(Dapp),
      );
      assert.strictEqual(pending._tag, "Handle");
    }),
  );

  it.effect("a message and typed data are signed, and nothing is sent", () =>
    Effect.gen(function* () {
      const [alice] = yield* Eth.accounts();
      // a permit for the chain of the node: one for another chain would move the wallet first
      const permit = { ...fixtures.permit, domain: { ...fixtures.permit.domain, chainId: 31337 } };
      const { signIn, signature } = yield* proof(permit).pipe(Effect.provide(Dapp));
      assert.strictEqual(Hex.size(signIn), 65);
      assert.strictEqual(Hex.size(signature), 65);
      assert.strictEqual(yield* Eth.getTransactionCount(alice!, "pending"), 0);
    }),
  );
});
