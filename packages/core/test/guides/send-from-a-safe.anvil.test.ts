import { assert } from "@effect/vitest";
import { Array, Effect, Fiber, Layer, Option, Redacted, Schedule, Stream } from "effect";
import {
  Address,
  type Call,
  Connection,
  Erc20,
  type Hash,
  Signature,
  Signer,
  SignOnly,
  Tx,
  Wallets,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { TestWallet } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import * as Safes from "../harness/safes.ts";
import * as Service from "../harness/safeService.ts";
import { alice, as, bob, carol, nobody, signerOf } from "../safe/owners.ts";
import { quickly, sendNow } from "../tx/kit.ts";
import { type Ethect, ethect, eventually, last } from "./ethect.ts";

// The guide `guides/send-from-a-safe`, run without React and without a browser: the functions of its
// `payroll.ts`, `link.ts`, `treasury.ts`, `Pay.tsx`, `review.ts`, `first-owner.ts` and
// `last-owner.ts`, as the page has them. The Safe is Safe's own contract, on the anvil of the harness,
// and its service is played in memory at the level of HTTP. `server.ts` has a test of its own, in
// `send-from-a-safe.test.ts`.
//
// One thing differs: `Safe.changes` asks every 10 ms, so that a test does not wait 15 seconds for
// each owner.

const ABC = [alice, bob, carol].map(({ address }) => address);

/** A Safe of alice, bob and carol that holds a thousand tokens. */
const funded = Effect.fnUntraced(function* (threshold: number) {
  const [from] = (yield* Eth.accounts()) as [Address.Address];
  const { safe } = yield* Safes.make({ owners: ABC, threshold });
  const usdc = yield* deploy(TokenCode);
  yield* sendNow(from, { to: usdc, data: Token.mint(safe, 1_000n) });
  return { safe, usdc };
});

// --- `payroll.ts` ----------------------------------------------------------------------------

const treasuryOf = (
  safe: Address.Address,
  owner: Redacted.Redacted<string>,
  apiKey: Redacted.Redacted<string>,
) =>
  Safe.signer(safe).pipe(
    Layer.provide(Signer.privateKey(owner)),
    Layer.provideMerge(SafeQueue.layer({ apiKey })),
  );

const submitted = (usdc: Address.Address) =>
  Tx.submit([Erc20(usdc).transfer(nobody, 200n), Erc20(usdc).transfer(carol.address, 150n)]);

const corrected = (usdc: Address.Address, to: Address.Address, nonce: number) =>
  Erc20(usdc).transfer(to, 15n).pipe(Tx.submit, Tx.fields({ nonce }));

// --- `link.ts` -------------------------------------------------------------------------------

const linkOf = (pending: Tx.Pending): Option.Option<string> =>
  Option.map(Safe.submitted(pending), ({ safe, execution }) =>
    execution?._tag === "Transactions"
      ? `https://etherscan.io/tx/${execution.hashes[0]}`
      : `https://app.safe.global/transactions/queue?safe=eth:${Address.checksum(safe)}`,
  );

// --- `treasury.ts` ---------------------------------------------------------------------------

const ownedBy = (owner: Address.Address, saved: ReadonlyArray<Address.Address>) =>
  Effect.forEach(
    saved,
    (safe) =>
      Safe.info(safe).pipe(
        Effect.asSome,
        Effect.catchTag("SafeError", () => Effect.succeedNone),
      ),
    { concurrency: "unbounded" },
  ).pipe(Effect.map((read) => Array.getSomes(read).filter(({ owners }) => owners.includes(owner))));

const payFrom = (safe: Address.Address, calls: ReadonlyArray<Call.Call<unknown, unknown>>) =>
  Tx.submit(calls).pipe(Effect.provide(Safe.signer(safe)));

const sentence = ({ _tag, confirmedBy, notYet, required }: Safe.Status | Safe.Missing): string => {
  if (_tag === "Confirming")
    return `${confirmedBy.length} of ${required} signed. Not yet: ${notYet.map(Address.checksum).join(", ")}`;
  if (_tag === "Confirmed") return "Signed. An owner has to execute it";
  if (_tag === "Executed") return "Paid";
  if (_tag === "Missing") return "The queue does not have this payment. Propose it again";
  if (_tag === "Failed") return "The payment reverted, and nobody was paid";
  return "The owners did something else instead";
};

const progress = (pending: Tx.Pending) =>
  Safe.changes(pending, { interval: "10 millis" }).pipe(
    Stream.map(sentence),
    Stream.catch(({ message }) => Stream.make(message)),
  );

// --- `Pay.tsx` -------------------------------------------------------------------------------

type App = Ethect<SafeQueue.SafeQueue>;

/** `Pay`, mounted: what it shows, and its clicks. */
const pay = Effect.fnUntraced(function* (
  app: App,
  props: {
    readonly owner: Address.Address;
    readonly saved: ReadonlyArray<Address.Address>;
    readonly calls: ReadonlyArray<Call.Call<unknown, unknown>>;
  },
) {
  let safes: ReadonlyArray<Safe.Info> = [];
  let pending: Tx.Pending | undefined;
  let error = "";
  const onFailure = ({ message }: { message: string }) => void (error = message);
  yield* app.click(
    Effect.match(ownedBy(props.owner, props.saved), {
      onSuccess: (found) => void (safes = found),
      onFailure,
    }),
  );
  return {
    view: () => ({
      buttons: safes.map(
        ({ address, owners, threshold }) =>
          `Pay from ${Address.checksum(address)}, ${threshold} of ${owners.length}`,
      ),
      pending,
      error,
    }),
    pay: (safe: Address.Address) => {
      error = "";
      return app.click(
        Effect.match(payFrom(safe, props.calls), {
          onSuccess: (value) => void (pending = value),
          onFailure,
        }),
      );
    },
    show: (pending: Tx.Pending) => app.useStream(progress(pending), "…"),
  };
});

// --- `review.ts` -----------------------------------------------------------------------------

const waiting = (safe: Address.Address, usdc: Address.Address) =>
  Effect.gen(function* () {
    const transactions = yield* Safe.waiting(safe);
    return transactions.map((transaction) => {
      const lines = Safe.describe(transaction, [Erc20(usdc)]).map(({ text }) => text);
      return { transaction, says: [`#${transaction.fields.nonce}`, ...lines].join("\n") };
    });
  });

const find = (safe: Address.Address, safeTxHash: Hash.Hash) =>
  Effect.map(
    Safe.waiting(safe),
    Array.findFirst((one) => one.safeTxHash === safeTxHash),
  );

const approve = (transaction: Safe.Transaction) =>
  Effect.gen(function* () {
    const signed = yield* Safe.sign(transaction);
    yield* Safe.propose(signed);
    const { _tag } = yield* Safe.status(signed);
    const { nonce } = yield* Safe.info(signed.safe);
    if (_tag === "Confirmed" && signed.fields.nonce === nonce) yield* Safe.execute(signed);
  });

// --- `first-owner.ts` and `last-owner.ts` ------------------------------------------------------

const ask = (safe: Address.Address, usdc: Address.Address, to: Address.Address) =>
  Effect.gen(function* () {
    const calls = [Erc20(usdc).transfer(to, 200n)];
    const transaction = yield* Safe.prepare(safe, calls, { note: "Invoice 1207" });
    return Safe.toJson(yield* Safe.sign(transaction));
  });

const finish = (text: string) =>
  Effect.gen(function* () {
    const transaction = yield* Safe.fromJson(text);
    const signed = yield* Safe.sign(transaction);
    return yield* Tx.wait(yield* Safe.execute(signed));
  });

const apiKey = Redacted.make("a-test-key");

anvil("guides/send-from-a-safe", (it) => {
  it.effect("pays the team once a second owner has signed and executed it", () =>
    Effect.gen(function* () {
      const { safe, usdc } = yield* funded(2);
      const service = Service.make(ABC);
      const Treasury = treasuryOf(safe, Redacted.make(alice.hex), apiKey).pipe(
        Layer.provide(service.layer),
      );
      yield* Effect.gen(function* () {
        const pending = yield* submitted(usdc);
        const checksummed = Address.checksum(safe);
        assert.strictEqual(
          Option.getOrThrow(linkOf(pending)),
          `https://app.safe.global/transactions/queue?safe=eth:${checksummed}`,
        );
        const waited = yield* Effect.forkChild(Tx.wait(pending));

        // the second owner, in another program: the same queue, and a key of its own
        yield* Effect.gen(function* () {
          const [found, ...others] = yield* waiting(safe, usdc);
          assert.deepStrictEqual(others, []);
          const token = Address.checksum(usdc);
          assert.deepStrictEqual(found!.says.split("\n"), [
            "#0",
            `transfer(${Address.checksum(nobody)}, 200) on ${token}`,
            `transfer(${Address.checksum(carol.address)}, 150) on ${token}`,
          ]);
          // from a link, by the hash that is in it
          const { safeTxHash } = Option.getOrThrow(Safe.submitted(pending));
          assert.deepStrictEqual(yield* find(safe, safeTxHash), Option.some(found!.transaction));
          yield* approve(found!.transaction);
          // it leaves the queue with its block
          yield* Effect.repeat(find(safe, safeTxHash), {
            until: Option.isNone,
            schedule: Schedule.spaced("10 millis"),
          });
        }).pipe(as(bob));

        const [receipt] = yield* Fiber.join(waited);
        assert.strictEqual(receipt!.from, bob.address);
        assert.strictEqual(yield* Erc20(usdc).balanceOf(nobody), 200n);
        assert.strictEqual(yield* Erc20(usdc).balanceOf(carol.address), 150n);
        assert.deepStrictEqual(yield* waiting(safe, usdc), []);
      }).pipe(Effect.provide(Treasury));
    }).pipe(quickly),
  );

  it.effect("approves one that waits behind another, and executes it when it is its turn", () =>
    Effect.gen(function* () {
      const { safe, usdc } = yield* funded(2);
      yield* Effect.gen(function* () {
        const first = yield* submitted(usdc);
        const second = yield* corrected(usdc, nobody, 1);
        const [one, two] = yield* waiting(safe, usdc);
        // the signature is kept, and nothing is executed: the first one is not
        yield* approve(two!.transaction).pipe(as(bob));
        assert.strictEqual((yield* Safe.status(second))._tag, "Confirmed");
        assert.strictEqual((yield* Safe.info(safe)).nonce, 0);
        yield* approve(one!.transaction).pipe(as(bob));
        yield* Tx.wait(first);
        // any owner executes it now, with the signatures that are there
        const [left] = yield* waiting(safe, usdc);
        assert.lengthOf(left!.transaction.confirmations, 2);
        yield* approve(left!.transaction).pipe(as(carol));
        yield* Tx.wait(second);
        assert.strictEqual(yield* Erc20(usdc).balanceOf(nobody), 215n);
      }).pipe(Effect.provide(Safe.signer(safe)), as(alice), Effect.provide(SafeQueue.memory));
    }).pipe(quickly),
  );

  it.effect("only proposes, with a key that sends nothing, even when it is enough", () =>
    Effect.gen(function* () {
      const { safe, usdc } = yield* funded(1);
      // `bot`, of "Propose, and never execute"
      const Bot = Safe.proposer(safe).pipe(
        Layer.provide(SignOnly.privateKey(Redacted.make(alice.hex))),
        Layer.provideMerge(SafeQueue.memory),
      );
      yield* Effect.gen(function* () {
        const pending = yield* submitted(usdc);
        assert.strictEqual((yield* Safe.status(pending))._tag, "Confirmed");
        assert.strictEqual((yield* Safe.info(safe)).nonce, 0);
        assert.lengthOf(yield* waiting(safe, usdc), 1);
      }).pipe(Effect.provide(Bot));
    }).pipe(quickly),
  );

  it.effect("replaces one that waits, and the wrong one never runs", () =>
    Effect.gen(function* () {
      const { safe, usdc } = yield* funded(2);
      const service = Service.make(ABC);
      const Treasury = treasuryOf(safe, Redacted.make(alice.hex), apiKey).pipe(
        Layer.provide(service.layer),
      );
      yield* Effect.gen(function* () {
        const wrong = yield* submitted(usdc);
        const { nonce } = yield* Safe.status(wrong);
        const right = yield* corrected(usdc, nobody, nonce);
        const { safeTxHash } = Option.getOrThrow(Safe.submitted(right));
        // both ask for the same place
        const both = yield* waiting(safe, usdc);
        assert.deepStrictEqual(
          both.map(({ transaction }) => transaction.fields.nonce),
          [nonce, nonce],
        );
        const { transaction } = both.find((one) => one.transaction.safeTxHash === safeTxHash)!;
        yield* approve(transaction).pipe(as(bob));
        yield* Tx.wait(right);
        yield* Anvil.mine(10);
        assert.strictEqual((yield* Safe.status(wrong))._tag, "Replaced");
        assert.strictEqual(yield* Erc20(usdc).balanceOf(nobody), 15n);
      }).pipe(Effect.provide(Treasury));
    }).pipe(quickly),
  );

  it.effect("links to the transaction when the owner sent it at once", () =>
    Effect.gen(function* () {
      const { safe, usdc } = yield* funded(1);
      // `alone`, of "Without a service"
      const Alone = Safe.signer(safe).pipe(
        Layer.provide([Signer.privateKey(Redacted.make(alice.hex)), SafeQueue.memory]),
      );
      yield* Effect.gen(function* () {
        const pending = yield* submitted(usdc);
        const [receipt] = yield* Tx.wait(pending);
        assert.strictEqual(
          Option.getOrThrow(linkOf(pending)),
          `https://etherscan.io/tx/${receipt!.transactionHash}`,
        );
      }).pipe(Effect.provide(Alone));
      assert.strictEqual(yield* Erc20(usdc).balanceOf(nobody), 200n);
    }).pipe(quickly),
  );

  it.effect("pays from the Safe a person picks, with the connected wallet as its owner", () =>
    Effect.gen(function* () {
      const { safe, usdc } = yield* funded(2);
      const { safe: ofOthers } = yield* Safes.make({ owners: [bob.address], salt: 1n });
      const wallet = yield* TestWallet.make({ accounts: [alice.address] });
      const app = yield* ethect(Layer.merge(Wallets.of([wallet.wallet]), SafeQueue.memory));
      yield* app.click(Connection.connect(wallet.wallet));
      const component = yield* pay(app, {
        owner: alice.address,
        // the second is no Safe here, and the third is not theirs
        saved: [safe, nobody, ofOthers],
        calls: [Erc20(usdc).transfer(nobody, 200n), Erc20(usdc).transfer(carol.address, 150n)],
      });
      assert.deepStrictEqual(component.view().buttons, [
        `Pay from ${Address.checksum(safe)}, 2 of 3`,
      ]);
      yield* component.pay(safe);
      assert.strictEqual(component.view().error, "");
      const { renders } = component.show(component.view().pending!);
      yield* eventually(() => last(renders)?.startsWith("1 of 2 signed. Not yet: 0x7099") === true);

      // the second owner signs, and executes: in this page too, with the key of bob
      const [found] = yield* yield* app.click(waiting(safe, usdc));
      yield* app.click(approve(found!.transaction).pipe(Effect.provide(signerOf(bob))));
      yield* eventually(() => last(renders) === "Paid");
      assert.strictEqual(yield* Erc20(usdc).balanceOf(nobody), 200n);
    }),
  );

  it.effect("passes a transaction from one owner to the next as text", () =>
    Effect.gen(function* () {
      const { safe, usdc } = yield* funded(2);
      const text = yield* ask(safe, usdc, nobody).pipe(as(alice));
      const [receipt] = yield* finish(text).pipe(as(bob));
      assert.strictEqual(receipt!.from, bob.address);
      assert.strictEqual(yield* Erc20(usdc).balanceOf(nobody), 200n);
    }).pipe(quickly),
  );

  it.effect("makes a Safe where it said, and its owners sign a message", () =>
    Effect.gen(function* () {
      yield* Safes.published("1.4.1");
      const setup: Safe.Setup = { owners: ABC, threshold: 1 };
      yield* Tx.send(yield* Safe.deploy(setup));
      const safe = yield* Safe.predict(setup);
      assert.deepStrictEqual((yield* Safe.info(safe)).owners, ABC);
      const signature = yield* Signer.signMessage("hello").pipe(
        Effect.provide(Safe.signer(safe).pipe(Layer.provide(SafeQueue.memory))),
      );
      assert.isTrue(yield* Signature.verifyMessage({ address: safe, message: "hello", signature }));
    }).pipe(quickly, as(alice)),
  );
});
