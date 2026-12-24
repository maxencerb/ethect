/** The Safe that `TestSafe` plays, read as a Safe: by the node, and by its queue. */
import { assert } from "@effect/vitest";
import { Effect, Fiber, Layer, Stream } from "effect";
import { Address, Call, Connection, Erc20, Signer, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeApp, SafeQueue } from "../../src/safe.ts";
import { TestSafe } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { quickly, sendNow } from "../tx/kit.ts";

const bob = Address.makeUnsafe("0x70997970c51812dc3a010c7d01b50e0d17dc79c8");
const carol = Address.makeUnsafe("0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc");
/** The node has no key of theirs. */
const zoe = Address.makeUnsafe("0x00000000000000000000000000000000000020e0");

const app = { name: "Payroll", url: "https://payroll.example" };

/** The app, in the browser of whoever looks at this page. */
const opened =
  (page: TestSafe.TestSafe) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.andThen(Connection.reconnect, program).pipe(
      quickly,
      Effect.provide(
        Signer.connected().pipe(
          Layer.provideMerge(Connection.layer()),
          Layer.provideMerge(SafeApp.wallets),
          Layer.provideMerge(Layer.merge(page.layer, page.queue)),
        ),
      ),
    );

/** Where a transaction stands, each time it changes. */
const followed = (transaction: Safe.Transaction) =>
  Safe.changes(transaction, { interval: "10 millis" });

anvil("TestSafe, read as a Safe", (it) => {
  it.effect("is a Safe on its node", () =>
    Effect.gen(function* () {
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      const page = yield* TestSafe.make({ owners: [alice, bob, zoe], threshold: 2 });
      assert.deepStrictEqual(yield* Safe.info(page.address), {
        address: page.address,
        chainId: 31337,
        version: "1.4.1",
        owners: [alice, bob, zoe],
        threshold: 2,
        nonce: 0,
        modules: [],
      });
    }),
  );

  it.effect("says what waits to the next owner, with who signed it and which app asked", () =>
    Effect.gen(function* () {
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      const page = yield* TestSafe.make({ owners: [alice, bob, zoe], threshold: 3, app });
      yield* Anvil.setBalance(page.address, 100n);
      const calls = [
        { to: bob, value: 1n },
        { to: carol, value: 2n },
      ];
      const pending = yield* Tx.submit(calls).pipe(opened(page));

      yield* Effect.gen(function* () {
        const [transaction, ...others] = yield* Safe.waiting(page.address);
        assert.deepStrictEqual(others, []);
        const { safeTxHash, origin, proposedBy, confirmations } = transaction!;
        assert.strictEqual(pending._tag, "Handle");
        assert.strictEqual(safeTxHash, (pending as Tx.Handle).id);
        assert.deepStrictEqual(
          transaction!.calls.map(({ to, value }) => ({ to, value })),
          calls,
        );
        assert.deepStrictEqual([origin, proposedBy], [app, alice]);
        assert.deepStrictEqual(
          confirmations.map(({ owner }) => owner),
          [alice],
        );

        // one signs with a key the node has, and one on chain
        const states = yield* Effect.forkChild(Stream.runCollect(followed(transaction!)));
        yield* page.confirm(safeTxHash, bob);
        yield* page.confirm(safeTxHash, zoe);
        const status = yield* Safe.status(transaction!);
        assert.deepInclude(status, {
          _tag: "Confirmed",
          required: 3,
          confirmedBy: [alice, bob, zoe],
          notYet: [],
        });
        const hash = yield* page.execute(safeTxHash);
        const last = (yield* Fiber.join(states)).at(-1);
        assert.deepInclude(last, { _tag: "Executed", hash });
        assert.deepStrictEqual(yield* Safe.waiting(page.address), []);
        assert.strictEqual((yield* Safe.info(page.address)).nonce, 1);
        assert.strictEqual((yield* Eth.getBalance(carol)) % 10n, 2n);
      }).pipe(opened(page.as(bob)));
    }),
  );

  it.effect("says what took the place of another, once it is ten blocks deep", () =>
    Effect.gen(function* () {
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      const page = yield* TestSafe.make({ owners: [alice, bob], threshold: 2 });
      yield* Effect.gen(function* () {
        yield* Tx.submit({ to: bob });
        yield* Tx.submit({ to: carol });
        const [first, second] = yield* Safe.waiting(page.address);
        yield* page.reject(first!.safeTxHash);
        assert.deepStrictEqual(
          (yield* Safe.waiting(page.address)).map(({ safeTxHash }) => safeTxHash),
          [second!.safeTxHash],
        );
        yield* Anvil.mine(10);
        assert.strictEqual((yield* Safe.status(first!))._tag, "Replaced");
        // the calls fail, and the nonce is used all the same
        yield* page.confirm(second!.safeTxHash, bob);
        yield* page.fail(second!.safeTxHash);
        assert.strictEqual((yield* Safe.status(second!))._tag, "Failed");
        assert.strictEqual((yield* Safe.info(page.address)).nonce, 2);
      }).pipe(opened(page));
    }),
  );

  it.effect("has a queue of its own Safe alone, which takes nothing from a program", () =>
    Effect.gen(function* () {
      const page = yield* TestSafe.make({ owners: [bob, carol], threshold: 2 });
      yield* Effect.gen(function* () {
        yield* Tx.submit({ to: bob });
        const [transaction] = yield* Safe.waiting(page.address);
        const { queue } = page;
        const proposed = yield* Effect.flip(Safe.propose(transaction!));
        assert.deepInclude(proposed, { _tag: "SafeQueueError", reason: { _tag: "Refused" } });
        yield* Effect.gen(function* () {
          const asked = yield* SafeQueue.SafeQueue;
          const { safe, chainId, safeTxHash } = transaction!;
          assert.deepStrictEqual(yield* asked.waiting({ safe: bob, chainId }), []);
          assert.deepStrictEqual(yield* asked.waiting({ safe, chainId: 1 }), []);
          for (const of of [
            { safe: bob, chainId, safeTxHash },
            { safe, chainId, safeTxHash: `0x${"11".repeat(32)}` as typeof safeTxHash },
          ]) {
            assert.strictEqual((yield* Effect.flip(asked.get(of))).reason._tag, "NotFound");
          }
        }).pipe(Effect.provide(queue));
      }).pipe(opened(page));
    }),
  );

  it.effect("is another Safe each time, and its nonce goes on at an address of before", () =>
    Effect.gen(function* () {
      const both = Effect.gen(function* () {
        const pages = [yield* TestSafe.make(), yield* TestSafe.make()] as const;
        assert.notStrictEqual(pages[0].address, pages[1].address);
        for (const page of pages) {
          yield* opened(page)(Tx.submit({ to: bob }));
          assert.isTrue(page.address.startsWith("0x5afe"));
        }
        return pages.map(({ address }) => address);
      }).pipe(Effect.scoped);
      const before = yield* both;
      assert.deepStrictEqual(yield* both, before);
      const page = yield* TestSafe.make({ address: before[0]! });
      assert.strictEqual((yield* Safe.info(page.address)).nonce, 2);
      yield* Effect.gen(function* () {
        assert.strictEqual((yield* SafeApp.info).nonce, 2);
        yield* Tx.submit({ to: bob });
        assert.strictEqual((yield* SafeApp.info).nonce, 3);
      }).pipe(opened(page));
    }),
  );

  it.effect("is looked at by an owner, or by somebody who can sign nothing", () =>
    Effect.gen(function* () {
      const page = yield* TestSafe.make({ owners: [carol, bob], threshold: 2 });
      const bobs = page.as(bob);
      // each has a window of their own
      yield* page.refuseNext;
      yield* opened(bobs)(Tx.submit({ to: carol }));
      const [waiting] = yield* page.waiting;
      assert.deepStrictEqual(waiting!.confirmedBy, [bob]);
      const refused = yield* opened(page)(Effect.flip(Tx.submit({ to: carol })));
      assert.strictEqual(refused._tag, "SignerRejected");
      assert.strictEqual((yield* bobs.waiting).length, 1);
      const [asked] = yield* Effect.provide(Safe.waiting(page.address), page.queue);
      assert.strictEqual(asked!.proposedBy, bob);

      yield* Effect.gen(function* () {
        assert.isTrue((yield* SafeApp.info).readOnly);
        const refused = yield* Effect.flip(Tx.submit({ to: carol }));
        assert.strictEqual(refused._tag, "SignerRejected");
      }).pipe(opened(bobs.as(zoe)));
    }),
  );

  it.effect("has the tokens the test names, once it has some", () =>
    Effect.gen(function* () {
      const [alice] = (yield* Eth.accounts()) as [Address.Address];
      const [usdc, none] = [yield* deploy(TokenCode), yield* deploy(TokenCode)];
      const page = yield* TestSafe.make({ tokens: [usdc, none] });
      yield* sendNow(alice, { to: usdc, data: Token.mint(page.address, 1_000n) });
      const balances = yield* opened(page)(SafeApp.balances());
      const [symbol, decimals] = yield* Call.all([Erc20(usdc).symbol(), Erc20(usdc).decimals()]);
      assert.strictEqual(balances.length, 2);
      assert.deepInclude(balances[1], { token: usdc, amount: 1_000n, symbol, decimals });
    }),
  );
});
