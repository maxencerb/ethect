/** Signing in with a Safe, from the page inside Safe{Wallet} to the check of the server. */
import { assert } from "@effect/vitest";
import { Effect, Fiber, Latch, Layer } from "effect";
import { Address, Connection, Signer, Tx, Wallets } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { SafeApp } from "../../src/safe.ts";
import { make as speaking } from "../../src/safe/app/messages.ts";
import { Siwe } from "../../src/siwe.ts";
import { TestSafe } from "../../src/testing.ts";
import { open } from "../../src/testing/safe/page.ts";
import { anvil } from "../harness/anvil.ts";
import { quickly } from "../tx/kit.ts";

const bob = Address.makeUnsafe("0x70997970c51812dc3a010c7d01b50e0d17dc79c8");
const expected: Siwe.Expected = { domain: "app.example.com", chainId: 31337 };

/** Opens the app in the page of the test, and connects the Safe around it. */
const opened =
  (page: Pick<TestSafe.TestSafe, "layer">) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.andThen(Connection.reconnect, program).pipe(
      quickly,
      Effect.provide(
        Signer.connected().pipe(
          Layer.provideMerge(Connection.layer()),
          Layer.provideMerge(SafeApp.wallets),
          Layer.provideMerge(page.layer),
        ),
      ),
    );

/** What the page writes, with a nonce of the server. */
const fields = Effect.map(Siwe.nonce, (nonce) => ({
  domain: "app.example.com",
  uri: "https://app.example.com",
  chainId: 31337,
  nonce,
}));

const reasonOf = <
  A,
  E extends { readonly _tag: string; readonly reason?: { readonly _tag: string } },
  R,
>(
  effect: Effect.Effect<A, E, R>,
) => Effect.map(Effect.flip(effect), (error) => error.reason?._tag ?? error._tag);

anvil("A sign-in with a Safe", (it) => {
  it.effect('is good with the empty signature "0x", when the owners sign on chain', () =>
    Effect.gen(function* () {
      const page = yield* TestSafe.make({ signsOnChain: true });
      const [first, second] = yield* opened(page)(
        Effect.gen(function* () {
          const [safe] = yield* Wallets.get;
          return [
            // the Safe is connected when the page opens, or by a click
            yield* Siwe.signIn(yield* fields),
            yield* Siwe.connect(safe!, yield* fields),
          ] as const;
        }),
      );
      assert.strictEqual(first.signature, "0x");
      assert.strictEqual(second.signature, "0x");
      assert.notStrictEqual(first.message, second.message);

      // the server has its node, and nothing of the page. The body of a request is JSON
      const body: Siwe.Signed = JSON.parse(JSON.stringify(first));
      assert.strictEqual((yield* Siwe.verify(body, expected)).address, page.address);
      assert.strictEqual(yield* reasonOf(Siwe.verify(body, expected)), "Nonce");
      assert.strictEqual((yield* Siwe.verify(second, expected)).address, page.address);

      // a message the owners did not sign has no signature, and an account with no code has none
      const { message } = yield* Siwe.make({ ...(yield* fields), address: page.address }).pipe(
        Effect.map(({ text }) => ({ message: text })),
      );
      const unsigned = { message, signature: "0x" } as const;
      assert.strictEqual(yield* reasonOf(Siwe.verify(unsigned, expected)), "Signature");
      const ofKey = {
        ...first,
        message: first.message.replace(/^0x.{40}$/m, Address.checksum(bob)),
      };
      assert.strictEqual(yield* reasonOf(Siwe.verify(ofKey, expected)), "Signature");
    }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );

  it.effect("waits for every owner it takes, and is good once the last one signed", () =>
    Effect.gen(function* () {
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      const page = yield* TestSafe.make({ owners: [alice, bob], threshold: 2 });
      const signed = yield* opened(page)(
        Effect.gen(function* () {
          const signing = yield* Effect.forkChild(Siwe.signIn(yield* fields));
          const [asked] = yield* page.messages.pipe(
            Effect.repeat({ until: (messages) => messages.length > 0 }),
          );
          yield* page.confirm(asked!.id, bob);
          return yield* Fiber.join(signing);
        }),
      );
      assert.strictEqual((yield* Siwe.verify(signed, expected)).address, page.address);
    }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );

  it.effect("given up, holds the next prompt back until its window is closed", () =>
    Effect.gen(function* () {
      const { frame, hands: page } = yield* open();
      const asked = Latch.makeUnsafe();
      const layer = Layer.effect(SafeApp.SafeApp)(
        speaking({
          ...frame,
          post: (message, origin) => {
            frame.post(message, origin);
            if ((message as { readonly method: string }).method === "signMessage")
              asked.openUnsafe();
          },
        }),
      );
      yield* opened({ layer })(
        Effect.gen(function* () {
          const [safe] = yield* Wallets.get;
          yield* page.leaveNext;
          const signing = yield* Effect.forkChild(Siwe.connect(safe!, yield* fields));
          yield* asked.await;
          yield* Fiber.interrupt(signing);
          assert.strictEqual((yield* Connection.get).status, "connected");

          // a page cannot close a window of Safe{Wallet}: a payment over it would hear "rejected"
          const pay = Tx.submit({ to: bob });
          const held = yield* Effect.flip(pay);
          assert.strictEqual(held._tag === "SignerError" && held.reason._tag, "RequestPending");
          assert.include(held.message, "finish or close it first");
          assert.deepStrictEqual(yield* page.waiting, []);

          yield* page.close;
          const receipts = yield* Effect.flatMap(pay, Tx.wait);
          assert.strictEqual(receipts.length, 1);
        }),
      );
    }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );
});
