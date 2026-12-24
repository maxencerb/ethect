/** What the page around says of the Safe, as an app reads it. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Option, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Address, Hash, type Tx } from "../../src/index.ts";
import { make } from "../../src/safe/app/messages.ts";
import * as SafeApp from "../../src/safe/SafeApp.ts";
import { alice, bob } from "../signer/wallet/scripted.ts";
import { type Around, around, Refusal, type Script, SITE, turn } from "./around.ts";

const safe = Address.makeUnsafe("0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe");
const ID = Hash.keccak256Utf8("a transaction of the Safe");
const HASH = Hash.keccak256Utf8("the transaction that executed it");
const wire = Address.checksum;

const info = {
  safeAddress: wire(safe),
  chainId: 1,
  threshold: 2,
  owners: [wire(alice), wire(bob)],
  isReadOnly: true,
  nonce: 7,
  implementation: wire(alice),
  modules: [wire(bob)],
  guard: wire(alice),
  fallbackHandler: wire(bob),
  version: "1.3.0+L2",
};

/** Runs with this page around. */
const inside =
  (page: Around) =>
  <A, E>(program: Effect.Effect<A, E, SafeApp.SafeApp>) =>
    Effect.provide(program, Layer.effect(SafeApp.SafeApp)(make(page)));

const saying = (script: Script) => around(SITE, { getSafeInfo: () => info, ...script });

const pending: Tx.Handle = {
  _tag: "Handle",
  kind: "wallet",
  id: ID,
  chainId: 1,
  from: safe,
};

/** Where a transaction stands, as Safe's service tells of it. */
const details = (
  txStatus: string,
  signed: ReadonlyArray<Address.Address>,
  txHash: string | null = null,
) => ({
  txStatus,
  txHash,
  detailedExecutionInfo: {
    safeTxHash: ID,
    nonce: 7,
    confirmationsRequired: 2,
    confirmations: signed.map((owner) => ({ signer: { value: wire(owner) }, signature: "0x" })),
    signers: [{ value: wire(alice), name: "Alice" }, { value: wire(bob) }],
  },
});

describe("SafeApp.info", () => {
  it.effect("is the Safe, with what it does not have left out", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* inside(saying({}))(SafeApp.info), {
        address: safe,
        chainId: 1,
        version: "1.3.0+L2",
        owners: [alice, bob],
        threshold: 2,
        nonce: 7,
        modules: [bob],
        guard: alice,
        fallbackHandler: bob,
        readOnly: true,
      });
      const bare = { ...info, modules: null, guard: null, fallbackHandler: null, version: null };
      assert.deepStrictEqual(yield* inside(saying({ getSafeInfo: () => bare }))(SafeApp.info), {
        address: safe,
        chainId: 1,
        owners: [alice, bob],
        threshold: 2,
        nonce: 7,
        modules: [],
        readOnly: true,
      });
    }),
  );

  it.effect("says what cannot be read, and holds it", () =>
    Effect.gen(function* () {
      const page = saying({ getSafeInfo: () => ({ ...info, owners: ["alice"] }) });
      const error = yield* Effect.flip(inside(page)(SafeApp.info));
      assert.strictEqual(error.reason._tag, "Unreadable");
      assert.include(error.message, "answered getSafeInfo in a shape that cannot be read");
      assert.strictEqual(error.cause?._tag, "CodecError");
    }),
  );
});

describe("SafeApp.balances", () => {
  it.effect("is what the Safe has, and what it is worth", () =>
    Effect.gen(function* () {
      const item = (tokenInfo: object, balance: string, fiatBalance: string) => ({
        tokenInfo: { address: Address.zero, logoUri: null, ...tokenInfo },
        balance,
        fiatBalance,
        fiatConversion: "1",
      });
      const page = saying({
        getSafeBalances: () => ({
          fiatTotal: "3204.5",
          items: [
            item(
              { type: "NATIVE_TOKEN", name: "Ether", symbol: "ETH", decimals: 18 },
              "1000000000000000000",
              "3000",
            ),
            item(
              {
                type: "ERC20",
                address: wire(bob),
                name: "Example",
                symbol: "EX",
                decimals: 6,
                logoUri: "https://example.com/ex.png",
              },
              "204500000",
              "204.5",
            ),
            item(
              { type: "ERC721", address: wire(alice), name: "Art", symbol: "ART", decimals: null },
              "1",
              "0",
            ),
          ],
        }),
      });
      assert.deepStrictEqual(yield* inside(page)(SafeApp.balances({ currency: "USD" })), [
        { name: "Ether", symbol: "ETH", decimals: 18, amount: 10n ** 18n, worth: "3000" },
        {
          token: bob,
          name: "Example",
          symbol: "EX",
          decimals: 6,
          logo: "https://example.com/ex.png",
          amount: 204_500_000n,
          worth: "204.5",
        },
        { token: alice, name: "Art", symbol: "ART", decimals: 0, amount: 1n, worth: "0" },
      ]);
      yield* inside(page)(SafeApp.balances());
      assert.deepStrictEqual(
        page.sent.filter(({ method }) => method === "getSafeBalances").map(({ params }) => params),
        [{ currency: "usd" }, { currency: "usd" }],
      );
    }),
  );
});

describe("where a transaction stands", () => {
  it.effect("is asked by the hash the owners sign, in either form a submit gives it", () =>
    Effect.gen(function* () {
      const page = saying({ getTxBySafeTxHash: () => details("SUCCESS", [bob, alice], HASH) });
      const transactions: Tx.Transactions = {
        _tag: "Transactions",
        from: safe,
        chainId: 1,
        hashes: [ID],
      };
      for (const submitted of [pending, transactions]) {
        assert.deepStrictEqual(yield* inside(page)(SafeApp.status(submitted)), {
          _tag: "Executed",
          safeTxHash: ID,
          nonce: 7,
          required: 2,
          confirmedBy: [bob, alice],
          notYet: [],
          hash: HASH,
        });
      }
      assert.deepStrictEqual(page.sent.at(-1)!.params, { safeTxHash: ID });
    }),
  );

  it.effect("is followed until it is over, each state once", () =>
    Effect.gen(function* () {
      const states = [
        details("AWAITING_CONFIRMATIONS", []),
        details("AWAITING_CONFIRMATIONS", []),
        details("AWAITING_CONFIRMATIONS", [bob]),
        details("AWAITING_EXECUTION", [bob, alice]),
        // it ran, and Safe's service does not say yet in which transaction
        details("SUCCESS", [bob, alice]),
        details("SUCCESS", [bob, alice], HASH),
      ];
      const page = saying({ getTxBySafeTxHash: () => states.shift() });
      const followed = yield* SafeApp.changes(pending).pipe(
        Stream.map((status) => `${status._tag} ${status.confirmedBy.length}`),
        Stream.runCollect,
        inside(page),
        Effect.forkChild,
      );
      yield* turn;
      for (let i = 0; i < 5; i++) {
        yield* TestClock.adjust("5 seconds");
        yield* turn;
      }
      assert.deepStrictEqual(yield* Fiber.join(followed), [
        "Confirming 0",
        "Confirming 1",
        "Confirmed 2",
        "Executed 2",
      ]);
    }),
  );

  it.effect("is followed through an outage of Safe's service, asked less and less often", () =>
    Effect.gen(function* () {
      let service: "up" | "down" = "up";
      let state = details("AWAITING_CONFIRMATIONS", [bob]);
      const page = saying({
        getTxBySafeTxHash: () => {
          if (service === "down") throw new Refusal("Request failed");
          return state;
        },
      });
      const seen: Array<string> = [];
      const following = yield* SafeApp.changes(pending).pipe(
        Stream.runForEach((status) => Effect.sync(() => void seen.push(status._tag))),
        inside(page),
        Effect.forkChild,
      );
      yield* turn;
      service = "down";
      state = details("CANCELLED", [bob]);
      const minutes = Effect.fnUntraced(function* (count: number) {
        for (let i = 0; i < count * 30; i++) {
          yield* TestClock.adjust("2 seconds");
          yield* turn;
        }
      });
      yield* minutes(5);
      const asked = page.sent.length;
      yield* minutes(5);
      // once a minute by then
      assert.strictEqual(page.sent.length, asked + 5);
      assert.isUndefined(following.pollUnsafe());
      assert.deepStrictEqual(seen, ["Confirming"]);
      service = "up";
      yield* minutes(1);
      yield* Fiber.join(following);
      assert.deepStrictEqual(seen, ["Confirming", "Replaced"]);
    }),
  );

  it.effect("is not followed in no Safe, nor when nothing it hears can be read", () =>
    Effect.gen(function* () {
      const follow = (page: Around) =>
        Effect.flip(inside(page)(Stream.runDrain(SafeApp.changes(pending))));
      assert.strictEqual((yield* follow(around("https://other.example"))).reason._tag, "Outside");
      const odd = saying({ getTxBySafeTxHash: () => ({ txStatus: "LOST" }) });
      assert.strictEqual((yield* follow(odd)).reason._tag, "Unreadable");
    }),
  );
});

describe("a signature that was asked for before", () => {
  it.effect("is none while an owner is missing", () =>
    Effect.gen(function* () {
      const page = saying({});
      const asking = yield* Effect.forkChild(inside(page)(SafeApp.signedMessage("Hello")));
      yield* turn;
      yield* TestClock.adjust("5 seconds");
      assert.deepStrictEqual(yield* Fiber.join(asking), Option.none());
    }),
  );

  it.effect("fails when the page around does, and for what nobody can sign", () =>
    Effect.gen(function* () {
      const page = saying({
        getOffChainSignature: () => {
          throw new Refusal("Request failed");
        },
      });
      const refused = yield* Effect.flip(inside(page)(SafeApp.signedMessage("Hello")));
      assert.deepStrictEqual(refused.reason, { _tag: "Refused", answer: "Request failed" });
      const nonsense = yield* Effect.flip(
        inside(page)(
          SafeApp.signedTypedData({ domain: {}, types: {}, primaryType: "Order", message: {} }),
        ),
      );
      // nobody was asked: there is no answer
      assert.deepStrictEqual(nonsense.reason, { _tag: "Refused" });
      assert.include(nonsense.message, "This can be signed by nobody");
    }),
  );
});
