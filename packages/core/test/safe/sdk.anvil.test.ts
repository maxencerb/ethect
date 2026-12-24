/** The page of `TestSafe`, asked by the SDK of Safe itself: what it says is what an app of Safe reads. */
import { assert } from "@effect/vitest";
import SafeAppsSDK from "@safe-global/safe-apps-sdk";
import { Effect, Semaphore } from "effect";
import { hashMessage, hashTypedData } from "viem";
import { Address, type Hash } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import type { Received } from "../../src/safe/app/frame.ts";
import { open, type Options } from "../../src/testing/safe/page.ts";
import { anvil } from "../harness/anvil.ts";
import { turn } from "./around.ts";
import { page as browser } from "../wallets/page.ts";

const bob = Address.makeUnsafe("0x70997970c51812dc3a010c7d01b50e0d17dc79c8");
const typed = {
  domain: { name: "Example", version: "1", chainId: 31337, verifyingContract: bob },
  types: { Order: [{ name: "amount", type: "uint256" }] },
  primaryType: "Order",
  message: { amount: "12" },
};

// The SDK finds its page on `globalThis`, and the tests of a file run together: one at a time here.
const alone = Semaphore.withPermit(Semaphore.makeUnsafe(1));

/** The SDK in a page that has the page of the test around it. */
const inside = Effect.fnUntraced(function* (options?: Options) {
  const { frame, hands, keepNext } = yield* open(options);
  const page = { ...hands, frame, keepNext };
  const window = yield* browser;
  const parent = {
    // the SDK writes to any page around it: this is the one there is
    postMessage: (message: unknown) => page.frame.post(message, "https://app.safe.global"),
  };
  Object.assign(window, { parent, crypto: globalThis.crypto });
  const sdk = new SafeAppsSDK({ allowedDomains: [/^https:\/\/app\.safe\.global$/] });
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      page.frame.listen((message: Received) => {
        window.dispatchEvent(Object.assign(new Event("message"), message, { source: parent }));
      }),
    ),
    (stop) => Effect.sync(stop),
  );
  return { page, sdk };
});

anvil("TestSafe, asked by the SDK of Safe", (it) => {
  it.effect("says what the Safe is and has", () =>
    Effect.gen(function* () {
      const { page, sdk } = yield* inside();
      const info = yield* Effect.promise(() => sdk.safe.getInfo());
      assert.strictEqual(info.safeAddress, Address.checksum(page.address));
      assert.strictEqual(info.chainId, 31337);
      assert.strictEqual(info.threshold, 1);
      const balances = yield* Effect.promise(() => sdk.safe.experimental_getBalances());
      assert.strictEqual(balances.items[0]!.tokenInfo.symbol, "ETH");
      const block = yield* Effect.promise(() => sdk.eth.getBlockByNumber(["latest"]));
      assert.strictEqual(BigInt(block.number), yield* Eth.blockNumber());
    }).pipe(Effect.scoped, alone),
  );

  it.effect("has its owners send, and says where it stands", () =>
    Effect.gen(function* () {
      const [alice] = yield* Eth.accounts();
      const { page, sdk } = yield* inside({ owners: [alice!, bob], threshold: 2 });
      const txs = [{ to: Address.checksum(bob), value: "0", data: "0x" }];
      const { safeTxHash } = yield* Effect.promise(() => sdk.txs.send({ txs }));
      const id = safeTxHash as Hash.Hash;
      const standing = Effect.promise(() => sdk.txs.getBySafeTxHash(id));
      const states: Array<string> = [(yield* standing).txStatus];
      yield* page.confirm(id, bob);
      states.push((yield* standing).txStatus);
      const hash = yield* page.execute(id);
      const last = yield* standing;
      states.push(last.txStatus);
      assert.deepStrictEqual(states, ["AWAITING_CONFIRMATIONS", "AWAITING_EXECUTION", "SUCCESS"]);
      assert.strictEqual(last.txHash, hash);

      yield* page.refuseNext;
      const refused = yield* Effect.promise(() => sdk.txs.send({ txs }).catch((e: Error) => e));
      assert.instanceOf(refused, Error);
      assert.strictEqual(refused.message, "Transaction was rejected");
    }).pipe(Effect.scoped, alone),
  );

  it.effect("has its owners sign what the contract says is signed", () =>
    Effect.gen(function* () {
      const { sdk } = yield* inside();
      for (const [ask, digest] of [
        [() => sdk.txs.signMessage("Hello"), hashMessage("Hello")],
        [() => sdk.txs.signTypedMessage(typed), hashTypedData(typed as never)],
      ] as const) {
        const signed = yield* Effect.promise(ask);
        if (!("messageHash" in signed)) return assert.fail("signed by a transaction");
        const { messageHash } = signed;
        const signature = yield* Effect.promise(() => sdk.safe.getOffChainSignature(messageHash));
        const good = (hash: string) =>
          Effect.promise(() => sdk.safe.isMessageHashSigned(hash, signature));
        assert.isTrue(yield* good(digest));
        assert.isFalse(yield* good(hashMessage("Other")));
      }
    }).pipe(Effect.scoped, alone),
  );

  it.effect("has one window, and answers for the last request alone", () =>
    Effect.gen(function* () {
      const [alice] = yield* Eth.accounts();
      const txs = [{ to: Address.checksum(bob), value: "0", data: "0x" }];
      const { page, sdk } = yield* inside({ owners: [alice!, bob], threshold: 2 });
      /** What the app is told of a transaction: nothing yet, a hash, or a refusal. */
      const told = () => {
        const said: { answer?: string } = {};
        sdk.txs.send({ txs }).then(
          ({ safeTxHash }) => (said.answer = safeTxHash),
          ({ message }: Error) => (said.answer = message),
        );
        return Effect.as(turn, said);
      };
      const REJECTED = "Transaction was rejected";

      yield* page.leaveNext;
      const one = yield* told();
      assert.isUndefined(one.answer);
      yield* page.sign;
      yield* turn;
      assert.strictEqual(one.answer, (yield* page.waiting)[0]!.safeTxHash);

      // "Discard this transaction?" Yes: the second is refused, then signed all the same
      yield* page.leaveNext;
      const first = yield* told();
      const second = yield* told();
      assert.isUndefined(first.answer);
      assert.strictEqual(second.answer, REJECTED);
      assert.strictEqual((yield* page.waiting).length, 2);
      // the node has the key of the owner, and its window is open until it has signed
      yield* turn.pipe(
        Effect.andThen(page.waiting),
        Effect.repeat({ until: ([, last]) => last?.confirmedBy.length === 1 }),
      );
      yield* turn;

      // No: the first is signed, and neither is told
      yield* page.leaveNext;
      const kept = yield* told();
      yield* page.keepNext;
      const dropped = yield* told();
      yield* page.sign;
      yield* turn;
      assert.deepStrictEqual([kept.answer, dropped.answer], [undefined, undefined]);
      assert.strictEqual((yield* page.waiting).length, 3);

      yield* page.leaveNext;
      const closed = yield* told();
      yield* page.close;
      yield* turn;
      assert.strictEqual(closed.answer, REJECTED);
    }).pipe(Effect.scoped, alone),
  );

  it.effect("closes the window of a message signed on chain with no answer", () =>
    Effect.gen(function* () {
      const { page, sdk } = yield* inside({ signsOnChain: true });
      yield* page.refuseNext;
      let answered = false;
      void sdk.txs.signMessage("Hello").finally(() => (answered = true));
      yield* turn;
      assert.isFalse(answered);
      assert.deepStrictEqual(yield* page.waiting, []);
      // the next one has the window to itself
      const signed = yield* Effect.promise(() => sdk.txs.signMessage("Hello"));
      assert.property(signed, "safeTxHash");
    }).pipe(Effect.scoped, alone),
  );
});
