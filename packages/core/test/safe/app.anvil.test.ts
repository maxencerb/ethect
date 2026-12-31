/** An app opened in Safe{Wallet}, from its connection to its receipts, over a node. */
import { assert } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Layer, Option, Stream } from "effect";
import { TestClock } from "effect/testing";
import {
  Address,
  Connection,
  Erc20,
  Signature,
  Signer,
  Transport,
  Tx,
  Wallets,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { SafeApp } from "../../src/safe.ts";
import { TestSafe, TestWallet } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { quickly, sendNow } from "../tx/kit.ts";

const ETHER = 10n ** 18n;
const MESSAGE = "Sign in to Example";
const bob = Address.makeUnsafe("0x70997970c51812dc3a010c7d01b50e0d17dc79c8");
const carol = Address.makeUnsafe("0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc");

const permit: Signer.TypedData = {
  domain: { name: "Example", version: "1", chainId: 31337, verifyingContract: carol },
  types: {
    Order: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
  },
  primaryType: "Order",
  message: { to: bob, amount: 10n ** 30n },
};

/** Opens the app: its layers, with the page of the test around, and the Safe connected. */
const opened =
  (page: TestSafe.TestSafe) =>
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

const twoOfThree = Effect.gen(function* () {
  const [alice] = (yield* Eth.accounts()) as [Address.Address];
  const page = yield* TestSafe.make({ owners: [alice, bob, carol], threshold: 2 });
  return { alice, page };
});

/** The transaction that waits: there is one. */
const waiting = (page: TestSafe.TestSafe) =>
  Effect.map(page.waiting, ([status]) => status!.safeTxHash);

anvil("An app in a Safe", (it) => {
  it.effect("is connected to the Safe around it with no click", () =>
    Effect.gen(function* () {
      const page = yield* TestSafe.make();
      const [owner] = yield* Eth.accounts();
      yield* opened(page)(
        Effect.gen(function* () {
          assert.deepStrictEqual(yield* Connection.get, {
            _tag: "Connected",
            wallet: "safe",
            accounts: [page.address],
            chainId: 31337,
            host: true,
          });
          assert.deepStrictEqual(yield* SafeApp.info, {
            address: page.address,
            chainId: 31337,
            version: "1.4.1",
            owners: [owner!],
            threshold: 1,
            nonce: 0,
            modules: [],
            fallbackHandler: Address.makeUnsafe("0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99"),
            readOnly: false,
          });
        }),
      );
    }),
  );

  it.effect("sends one call, which its one owner executes at once", () =>
    Effect.gen(function* () {
      const page = yield* TestSafe.make();
      yield* Anvil.setBalance(page.address, ETHER);
      const before = yield* Eth.getBalance(bob, "latest");
      yield* opened(page)(
        Effect.gen(function* () {
          const pending = yield* Tx.submit({ to: bob, value: 5n });
          // the account is a contract: its wallet says what became of the call, and not the hash
          assert.strictEqual(pending._tag, "Handle");
          const receipts = yield* Tx.wait(pending);
          assert.deepStrictEqual(
            receipts.map(({ to }) => to),
            [page.address],
          );
          assert.strictEqual((yield* SafeApp.info).nonce, 1);
        }),
      );
      assert.strictEqual((yield* Eth.getBalance(bob, "latest")) - before, 5n);
      // the gas is paid by the owner
      assert.strictEqual(yield* Eth.getBalance(page.address, "latest"), ETHER - 5n);
      const [balance] = yield* SafeApp.balances({ currency: "EUR" }).pipe(
        Effect.provide(page.layer),
      );
      assert.deepStrictEqual(balance, {
        name: "Ether",
        symbol: "ETH",
        decimals: 18,
        amount: ETHER - 5n,
        worth: "0",
      });
    }),
  );

  it.effect("waits for the owners, and says who signed", () =>
    Effect.gen(function* () {
      const { alice, page } = yield* twoOfThree;
      const token = yield* deploy(TokenCode);
      yield* sendNow(alice, { to: token, data: Token.mint(page.address, 1_000n) });
      yield* opened(page)(
        Effect.gen(function* () {
          const pending = yield* Tx.submit([
            Erc20(token).transfer(bob, 100n),
            Erc20(token).transfer(carol, 200n),
          ]);
          const id = yield* waiting(page);
          const status = yield* SafeApp.status(pending);
          assert.deepStrictEqual(status, {
            _tag: "Confirming",
            safeTxHash: id,
            nonce: 0,
            required: 2,
            confirmedBy: [alice],
            notYet: [bob, carol],
          });
          const receipts = yield* Effect.forkChild(Tx.wait(pending), { startImmediately: true });
          const seen: Array<string> = [];
          // the owners act on what the app shows
          yield* SafeApp.changes(pending, { interval: "10 millis" }).pipe(
            Stream.runForEach((status) => {
              seen.push(status._tag);
              if (status._tag === "Confirming") return page.confirm(id, carol);
              return status._tag === "Confirmed" ? page.execute(id) : Effect.void;
            }),
          );
          assert.deepStrictEqual(seen, ["Confirming", "Confirmed", "Executed"]);
          const last = yield* SafeApp.status(pending);
          // both calls are in the one transaction that carol sent
          const [receipt, ...others] = yield* Fiber.join(receipts);
          assert.strictEqual(others.length, 0);
          assert.strictEqual(receipt!.from, carol);
          assert.strictEqual(last._tag === "Executed" && last.hash, receipt!.transactionHash);
          assert.strictEqual(yield* Erc20(token).balanceOf(bob), 100n);
          assert.strictEqual(yield* Erc20(token).balanceOf(carol), 200n);
          assert.deepStrictEqual(yield* page.waiting, []);
        }),
      );
    }),
  );

  it.effect("finds what it submitted when it is opened again", () =>
    Effect.gen(function* () {
      const { page } = yield* twoOfThree;
      const stored = yield* opened(page)(Effect.map(Tx.submit({ to: bob }), Tx.toJson));
      const id = yield* waiting(page);
      yield* page.confirm(id, bob);
      const hash = yield* page.execute(id);
      const pending = Option.getOrThrow(yield* Tx.fromJson(stored));
      const [receipt] = yield* opened(page)(Tx.wait(pending));
      assert.strictEqual(receipt!.transactionHash, hash);
    }),
  );

  it.effect("fails as any wallet when the user refuses", () =>
    Effect.gen(function* () {
      const page = yield* TestSafe.make();
      yield* opened(page)(
        Effect.gen(function* () {
          yield* page.refuseNext;
          const sent = yield* Effect.flip(Tx.submit({ to: bob }));
          assert.strictEqual(sent._tag, "SignerRejected");
          yield* page.refuseNext;
          const signed = yield* Effect.flip(Signer.signMessage(MESSAGE));
          assert.strictEqual(signed._tag, "SignerRejected");
          // the next one is asked again
          yield* Tx.submit({ to: bob });
        }),
      );
      const readOnly = yield* TestSafe.make({ readOnly: true });
      yield* opened(readOnly)(
        Effect.gen(function* () {
          assert.isTrue((yield* SafeApp.info).readOnly);
          const error = yield* Effect.flip(Tx.submit({ to: bob }));
          assert.strictEqual(error._tag, "SignerRejected");
        }),
      );
    }),
  );

  it.effect("shows one prompt at a time, and says so to the next one", () =>
    Effect.gen(function* () {
      const page = yield* TestSafe.make();
      yield* opened(page)(
        Effect.gen(function* () {
          yield* page.leaveNext;
          const asked = [
            yield* Effect.forkChild(Effect.asVoid(Tx.submit({ to: bob }))),
            yield* Effect.forkChild(Effect.asVoid(Signer.signMessage(MESSAGE))),
          ].map((prompt) => Fiber.await(prompt));
          // the user has signed nothing yet: the first to end is the one that is refused
          const refused = yield* Effect.raceAllFirst(asked);
          assert.isTrue(Exit.isFailure(refused));
          assert.include(String(refused), "Safe{Wallet} is already asking for a signature");
          assert.include(JSON.stringify(refused), '"RequestPending"');
          yield* page.sign;
          const ended = yield* Effect.all(asked);
          assert.strictEqual(ended.filter(Exit.isSuccess).length, 1);

          yield* page.leaveNext;
          const closed = yield* Effect.forkChild(Effect.flip(Tx.submit({ to: bob })));
          yield* page.close;
          assert.strictEqual((yield* Fiber.join(closed))._tag, "SignerRejected");
        }),
      );
    }),
  );

  /** The page, and what ends once the app has asked it for a transaction. */
  const noticed = (page: TestSafe.TestSafe) =>
    Effect.map(Deferred.make<void>(), (posted) => ({
      asked: Deferred.await(posted),
      layer: Layer.effect(SafeApp.SafeApp)(
        SafeApp.SafeApp.useSync((app) => ({
          ...app,
          request: (method, ...rest) =>
            Effect.andThen(
              method === "sendTransactions" ? Deferred.succeed(posted, undefined) : Effect.void,
              app.request(method, ...rest),
            ),
        })),
      ).pipe(Layer.provide(page.layer)),
    }));

  it.effect("leaves the window of a prompt that is given up, where the owner can sign still", () =>
    Effect.gen(function* () {
      const { alice, page } = yield* twoOfThree;
      const { asked, layer } = yield* noticed(page);
      yield* opened({ ...page, layer })(
        Effect.gen(function* () {
          yield* page.leaveNext;
          const submitting = yield* Effect.forkChild(Tx.submit({ to: bob }));
          yield* asked;
          yield* Fiber.interrupt(submitting);
          const next = yield* Effect.flip(Signer.signMessage(MESSAGE));
          assert.strictEqual(next._tag, "SignerError");
          assert.include(next.message, "finish or close it first");
          assert.deepStrictEqual(yield* page.waiting, []);
          yield* page.sign;
          const [found] = yield* page.waiting;
          assert.strictEqual(found?._tag, "Confirming");
          assert.deepStrictEqual(found?.confirmedBy, [alice]);
        }),
      );
    }),
  );

  it.effect("is told what became of a prompt its time limit gave up on", () =>
    Effect.gen(function* () {
      const page = yield* TestSafe.make();
      const { asked, layer } = yield* noticed(page);
      yield* opened({ ...page, layer })(
        Effect.gen(function* () {
          yield* page.leaveNext;
          const submitting = yield* Effect.forkChild(
            Effect.flip(Tx.submit({ to: bob }, { timeout: "1 second" })),
          );
          yield* asked;
          const lost = yield* Fiber.join(submitting);
          if (lost._tag !== "TxLost") return assert.fail(`${lost._tag}: ${lost.message}`);
          // the owner takes their time
          yield* page.sign;
          const [receipt] = yield* Tx.wait(lost.pending!);
          assert.strictEqual(receipt?.status, "success");
        }),
      );
    }),
  );

  it.effect("proposes the next one a minute after the owner chose Add to batch", () =>
    Effect.gen(function* () {
      const { alice, page } = yield* twoOfThree;
      const { asked, layer } = yield* noticed(page);
      yield* opened({ ...page, layer })(
        Effect.gen(function* () {
          yield* page.batchNext;
          const batched = yield* Effect.forkChild(Effect.flip(Tx.submit({ to: bob, value: 1n })));
          yield* asked;
          const next = yield* Effect.forkChild(Tx.submit({ to: bob, value: 2n }));
          yield* TestClock.adjust("1 minute");
          assert.isUndefined(next.pollUnsafe());
          assert.deepStrictEqual(yield* page.waiting, []);
          yield* TestClock.adjust("1 second");
          const pending = yield* Fiber.join(next);
          const [waiting, ...more] = yield* page.waiting;
          assert.deepStrictEqual(more, []);
          assert.deepStrictEqual(waiting!.confirmedBy, [alice]);
          assert.deepInclude(pending, { _tag: "Handle", id: waiting!.safeTxHash });
          // nobody is told that it was refused: the owner may still send the batch
          const lost = yield* Fiber.join(batched);
          assert.notStrictEqual(lost._tag, "SignerRejected");
          assert.include(lost.message, "does not say whether it was signed");
        }),
      );
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect('has no "Add to batch" for a message: it is for the transaction after it', () =>
    Effect.gen(function* () {
      const page = yield* TestSafe.make();
      const { asked, layer } = yield* noticed(page);
      yield* opened({ ...page, layer })(
        Effect.gen(function* () {
          yield* page.batchNext;
          yield* Signer.signMessage(MESSAGE);
          const batched = yield* Effect.forkChild(Tx.submit({ to: bob }));
          yield* asked;
          yield* SafeApp.info;
          assert.isUndefined(batched.pollUnsafe());
          assert.strictEqual((yield* SafeApp.info).nonce, 0);
        }),
      );
    }),
  );

  it.effect("goes on waiting for the owner when the user picks another wallet", () =>
    Effect.gen(function* () {
      const { alice, page } = yield* twoOfThree;
      const { asked, layer } = yield* noticed(page);
      const other = yield* TestWallet.make({ accounts: [alice] });
      const App = Signer.connected().pipe(
        Layer.provideMerge(Connection.layer()),
        Layer.provideMerge(Wallets.all([SafeApp.wallets, Wallets.of([other.wallet])])),
        Layer.provideMerge(layer),
      );
      yield* Effect.gen(function* () {
        yield* Connection.reconnect;
        yield* page.leaveNext;
        const submitting = yield* Effect.forkChild(Tx.submit({ to: bob }));
        yield* asked;
        yield* Connection.connect(other.wallet);
        yield* page.sign;
        const pending = yield* Fiber.join(submitting);
        assert.strictEqual(pending.from, page.address);
        // it is followed in the Safe: the wallet connected now does not know it
        assert.strictEqual((yield* SafeApp.status(pending))._tag, "Confirming");
        const unknown = yield* Effect.flip(Tx.wait(pending));
        assert.strictEqual(unknown._tag === "TxLost" && unknown.reason._tag, "UnknownBatch");
      }).pipe(quickly, Effect.provide(App));
    }),
  );

  it.effect("says at once that it is not the Safe's, when another wallet sent it", () =>
    Effect.gen(function* () {
      const { alice, page } = yield* twoOfThree;
      const other = yield* TestWallet.make({ accounts: [alice] });
      const App = Signer.connected().pipe(
        Layer.provideMerge(Connection.layer()),
        Layer.provideMerge(Wallets.all([SafeApp.wallets, Wallets.of([other.wallet])])),
        Layer.provideMerge(page.layer),
      );
      yield* Effect.gen(function* () {
        yield* Connection.reconnect;
        const ofSafe = yield* Tx.submit({ to: bob });
        yield* Connection.connect(other.wallet);
        const sent = yield* Tx.submit({ to: bob });
        const questions = [
          SafeApp.status(sent),
          Stream.runDrain(SafeApp.changes(sent)),
          // the Safe of this address on another chain is another Safe
          SafeApp.status({ ...ofSafe, chainId: 1 }),
          Stream.runDrain(SafeApp.changes({ ...ofSafe, chainId: 1 })),
        ];
        for (const question of questions) {
          const refused = yield* Effect.flip(Effect.asVoid(question));
          assert.strictEqual(refused.reason._tag, "Outside");
          assert.include(refused.message, `the page is in the Safe ${page.address}`);
        }
        const { message } = yield* Effect.flip(SafeApp.status(sent));
        assert.include(message, `sent by ${alice} on chain 31337`);
        assert.strictEqual((yield* SafeApp.status(ofSafe))._tag, "Confirming");
      }).pipe(quickly, Effect.provide(App));
    }),
  );

  it.effect("says that a transaction was replaced, failed, or waits still", () =>
    Effect.gen(function* () {
      const { page } = yield* twoOfThree;
      yield* opened(page)(
        Effect.gen(function* () {
          const replaced = yield* Tx.submit({ to: bob });
          yield* page.reject(yield* waiting(page));
          // a reorg could still run it in the place of the other
          assert.strictEqual((yield* SafeApp.status(replaced))._tag, "NonceUsed");
          yield* Anvil.mine(10);
          assert.strictEqual((yield* SafeApp.status(replaced))._tag, "Replaced");
          // Safe{Wallet} says 400 of it, as a wallet does of a batch that is still on its way
          assert.strictEqual((yield* Effect.flip(Tx.wait(replaced)))._tag, "TxLost");

          const failed = yield* Tx.submit({ to: bob });
          const id = yield* waiting(page);
          yield* page.confirm(id, bob);
          const hash = yield* page.fail(id);
          const status = yield* SafeApp.status(failed);
          assert.strictEqual(status._tag === "Failed" && status.hash, hash);
          const error = yield* Effect.flip(Tx.wait(failed));
          // the transaction that ran the calls is a success: the word of the wallet stands alone
          assert.strictEqual(error._tag === "TxLost" && error.reason._tag, "UnknownBatch");

          // more than the Safe has: the transaction of the owner reverts, and uses up nothing
          const poor = yield* Tx.submit({ to: bob, value: ETHER });
          const next = yield* waiting(page);
          yield* page.confirm(next, bob);
          const reverted = yield* Eth.getTransactionReceipt(yield* page.execute(next));
          assert.strictEqual(reverted!.status, "reverted");
          assert.strictEqual((yield* SafeApp.status(poor))._tag, "Confirmed");
          yield* Anvil.setBalance(page.address, ETHER);
          yield* page.execute(next);
          assert.strictEqual((yield* Tx.wait(poor)).length, 1);
        }),
      );
    }),
  );

  it.effect("says what ran before Safe's service has seen it", () =>
    Effect.gen(function* () {
      const { page } = yield* twoOfThree;
      const record = (id: string) =>
        Effect.map(
          SafeApp.SafeApp.use((app) => app.request("getTxBySafeTxHash", { safeTxHash: id })),
          (answer) => (answer as { readonly txStatus: string }).txStatus,
        );
      yield* opened(page)(
        Effect.gen(function* () {
          yield* page.lag;
          const paid = yield* Tx.submit({ to: bob });
          const id = yield* waiting(page);
          assert.strictEqual(yield* record(id), "AWAITING_CONFIRMATIONS");
          yield* page.confirm(id, bob);
          const hash = yield* page.execute(id);
          assert.strictEqual(yield* record(id), "CANCELLED");
          assert.deepInclude(yield* SafeApp.status(paid), { _tag: "Executed", hash });

          const replaced = yield* Tx.submit({ to: bob });
          yield* page.reject(yield* waiting(page));
          yield* Anvil.mine(10);
          // it has no record yet of the one that took the nonce
          assert.strictEqual((yield* SafeApp.status(replaced))._tag, "NonceUsed");
          yield* page.catchUp;
          assert.strictEqual(yield* record(id), "SUCCESS");
          assert.strictEqual((yield* SafeApp.status(replaced))._tag, "Replaced");
        }),
      );
    }),
  );

  it.effect("proposes nothing to the owners of another Safe the user went to", () =>
    Effect.gen(function* () {
      const { alice, page } = yield* twoOfThree;
      const other = yield* TestSafe.make({ owners: [alice, bob], threshold: 2 });
      yield* opened(page)(
        Effect.gen(function* () {
          yield* page.goTo(other);
          const { address } = yield* SafeApp.info;
          assert.strictEqual(address, other.address);
          const refused = yield* Effect.flip(Tx.submit({ to: bob }));
          assert.strictEqual(refused._tag === "SignerError" && refused.reason._tag, "Unauthorized");
          assert.deepStrictEqual([...(yield* page.waiting), ...(yield* other.waiting)], []);
          yield* page.goTo(page);
          yield* Tx.submit({ to: bob });
          assert.strictEqual((yield* page.waiting).length, 1);
          assert.strictEqual((yield* other.waiting).length, 0);
        }),
      );
      // a page that is loaded again is of the Safe that is shown
      yield* page.goTo(other);
      yield* opened(page)(Tx.submit({ to: bob }));
      assert.strictEqual((yield* other.waiting).length, 1);
    }),
  );

  it.effect("has a transaction in its block once it is executed, on a node slow to say so", () =>
    Effect.gen(function* () {
      const asked = new Map<string, number>();
      // a runner with few cores gives the hash well before the block
      const page = yield* TestSafe.make().pipe(
        Effect.updateService(Transport.Transport, (node) => ({
          ...node,
          request: (method, params) => {
            if (method !== "eth_getTransactionReceipt") return node.request(method, params);
            const of = JSON.stringify(params);
            const times = (asked.get(of) ?? 0) + 1;
            asked.set(of, times);
            return times <= 3 ? Effect.succeed(null) : node.request(method, params);
          },
        })),
      );
      yield* opened(page)(
        Effect.gen(function* () {
          const pending = yield* Tx.submit({ to: bob });
          assert.strictEqual((yield* SafeApp.status(pending))._tag, "Executed");
        }),
      );
      assert.strictEqual(asked.size, 1);
    }),
  );

  it.effect("gives the hash at once on a node that does not mine by itself", () =>
    Effect.gen(function* () {
      const { page } = yield* twoOfThree;
      yield* opened(page)(
        Effect.gen(function* () {
          for (const [stop, start] of [
            [Anvil.setAutomine(false), Anvil.mine()],
            [Anvil.setMiningPaused(true), Anvil.mine()],
          ]) {
            const pending = yield* Tx.submit({ to: bob });
            const id = yield* waiting(page);
            yield* page.confirm(id, bob);
            yield* stop!;
            const hash = yield* page.execute(id);
            assert.strictEqual((yield* SafeApp.status(pending))._tag, "Confirmed");
            yield* start!;
            const status = yield* SafeApp.status(pending);
            assert.strictEqual(status._tag === "Executed" && status.hash, hash);
            yield* Anvil.setAutomine(true);
          }
        }),
      );
    }),
  );

  it.effect("signs a message and typed data, which verify", () =>
    Effect.gen(function* () {
      const page = yield* TestSafe.make();
      const { address } = page;
      yield* opened(page)(
        Effect.gen(function* () {
          const signature = yield* Signer.signMessage(MESSAGE);
          assert.isTrue(yield* Signature.verifyMessage({ address, message: MESSAGE, signature }));
          assert.isFalse(yield* Signature.verifyMessage({ address, message: "Other", signature }));
          assert.deepStrictEqual(yield* SafeApp.signedMessage(MESSAGE), Option.some(signature));

          const typed = yield* Signer.signTypedData(permit);
          assert.isTrue(
            yield* Signature.verifyTypedData({ address, data: permit, signature: typed }),
          );
          assert.deepStrictEqual(yield* SafeApp.signedTypedData(permit), Option.some(typed));
        }),
      );
    }),
  );

  it.effect("waits for the owners a signature takes", () =>
    Effect.gen(function* () {
      const { alice, page } = yield* twoOfThree;
      const { address } = page;
      yield* opened(page)(
        Effect.gen(function* () {
          const signing = yield* Effect.forkChild(Signer.signMessage(MESSAGE));
          const asked = yield* page.messages.pipe(
            Effect.repeat({ until: (messages) => messages.length > 0 }),
          );
          assert.deepStrictEqual(
            asked.map(({ confirmedBy, message }) => ({ confirmedBy, message })),
            [{ confirmedBy: [alice], message: MESSAGE }],
          );
          yield* page.confirm(asked[0]!.id, bob);
          const signature = yield* Fiber.join(signing);
          assert.isTrue(yield* Signature.verifyMessage({ address, message: MESSAGE, signature }));
          assert.deepStrictEqual(yield* page.messages, []);
        }),
      );
    }),
  );

  it.effect("is given the empty signature of a message signed on chain, once it is good", () =>
    Effect.gen(function* () {
      const page = yield* TestSafe.make({ signsOnChain: true });
      const { address } = page;
      yield* opened(page)(
        Effect.gen(function* () {
          const signature = yield* Signer.signMessage(MESSAGE);
          assert.strictEqual(signature, "0x");
          assert.isTrue(yield* Signature.verifyMessage({ address, message: MESSAGE, signature }));
          assert.isFalse(yield* Signature.verifyMessage({ address, message: "Other", signature }));
        }),
      );
    }),
  );

  it.effect("refuses what a Safe has no place for, before the owners are asked", () =>
    Effect.gen(function* () {
      const { page } = yield* twoOfThree;
      yield* opened(page)(
        Effect.gen(function* () {
          const creation = yield* Effect.flip(Tx.submit({ data: "0x00" }));
          assert.strictEqual(creation._tag === "TxUnsupported" && creation.reason._tag, "Creation");
          const fields = yield* Effect.flip(Tx.submit({ to: bob }).pipe(Tx.fields({ gas: 1n })));
          assert.strictEqual(fields._tag === "TxUnsupported" && fields.reason._tag, "Signing");
          const elsewhere = yield* Effect.flip(Connection.switchChain(1));
          assert.include(elsewhere.message, "a Safe is on one chain, and this one is on 31337");
          const hex = yield* Effect.flip(Signer.signMessage("0x48656c6c6f"));
          assert.include(hex.message, "Safe{Wallet} would sign the text that 0x48656c6c6f");
          assert.deepStrictEqual(yield* page.waiting, []);
          assert.deepStrictEqual(yield* page.messages, []);
        }),
      );
    }),
  );

  it.effect("has a page that tells a test of its mistakes", () =>
    Effect.gen(function* () {
      const { page } = yield* twoOfThree;
      const none = `0x${"00".repeat(32)}` as const;
      yield* opened(page)(
        Effect.gen(function* () {
          yield* Tx.submit({ to: bob });
          yield* Tx.submit({ to: carol });
          const [first, second] = (yield* page.waiting).map(({ safeTxHash }) => safeTxHash);
          const said = (mistake: Effect.Effect<unknown, TestSafe.Error>) =>
            Effect.map(Effect.flip(mistake), ({ message }) => message);
          assert.include(yield* said(page.confirm(none, bob)), "no transaction");
          assert.include(yield* said(page.confirm(first!, page.address)), "is no owner");
          assert.include(yield* said(page.execute(first!)), "has 1 signatures of 2");
          assert.include(yield* said(page.execute(second!)), "the transaction of nonce 0 now");
        }),
      );
      const wrong = yield* Effect.flip(TestSafe.make({ threshold: 2 }));
      assert.include(wrong.message, "1 owners cannot ask for 2");
      // its code is on the node for as long as the scope
      const placed = yield* Effect.scoped(
        Effect.flatMap(TestSafe.make({ address: carol }), () => Eth.getCode(carol, "latest")),
      );
      assert.notStrictEqual(placed, "0x");
      assert.strictEqual(yield* Eth.getCode(carol, "latest"), "0x");
    }),
  );
});
