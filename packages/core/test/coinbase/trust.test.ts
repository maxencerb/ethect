/** What the page believes of a wallet whose words a test writes, and what it says of a payment. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Stream } from "effect";
import { TestClock } from "effect/testing";
import { HASH, wire } from "../signer/wallet/scripted.ts";
import { SIGNATURE, store } from "./app.ts";
import { connects, type Heard, type Said, scripted } from "./scripted.ts";

const HELLO = ["0x68656c6c6f", wire.alice];
const PAYMENT = [{ from: wire.alice, to: wire.bob, value: "0x1" }];

/** A person who says yes to everything. */
const yes = ({ action }: Heard): Said => {
  if (action.method === "wallet_connect") return { result: connects };
  if (action.method === "eth_sendTransaction") return { result: { value: HASH } };
  if (action.method === "wallet_sendCalls") return { result: { value: { id: "0xba7c" } } };
  return { result: { value: SIGNATURE } };
};

describe("CoinbaseWallet: a window that goes once it has answered", () => {
  it.live("the next request, in a click, has a window of its own", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({
        answer: yes,
        after: (window) => void setTimeout(window.leave, 30),
      });
      const app = yield* wallet.page();
      yield* app.ask("eth_requestAccounts");
      assert.strictEqual(yield* app.ask("personal_sign", HELLO), SIGNATURE);
      assert.strictEqual(yield* app.ask("eth_sendTransaction", PAYMENT), HASH);
      assert.strictEqual(wallet.windows.length, 3);
      assert.isTrue(wallet.windows[0]!.closed);
    }),
  );

  it.live("with no click, a payment is not given to it: it waits for one", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({
        answer: yes,
        after: (window) => void setTimeout(window.leave, 30),
      });
      const app = yield* wallet.page();
      yield* app.ask("eth_requestAccounts");
      wallet.browser.blocks = true;
      const shown = yield* Effect.forkChild(
        app.blocked.pipe(
          Stream.filter((blocked) => blocked !== undefined),
          Stream.runHead,
        ),
      );
      const paying = yield* Effect.forkChild(app.ask("eth_sendTransaction", PAYMENT));
      const waiting = yield* Fiber.join(shown);
      // connecting is all it was asked
      assert.strictEqual(wallet.heard.length, 1);
      wallet.browser.blocks = false;
      if (waiting._tag === "Some") yield* waiting.value.open;
      assert.strictEqual(yield* Fiber.join(paying), HASH);
      assert.strictEqual(wallet.heard.length, 2);
    }),
  );

  it.effect("with no click, one that stays is used again, after a second", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes });
      const app = yield* wallet.page();
      yield* app.ask("eth_requestAccounts");
      wallet.browser.blocks = true;
      const signing = yield* Effect.forkChild(app.ask("personal_sign", HELLO), {
        startImmediately: true,
      });
      yield* TestClock.adjust("999 millis");
      assert.strictEqual(wallet.heard.length, 1);
      yield* TestClock.adjust("1 millis");
      assert.strictEqual(yield* Fiber.join(signing), SIGNATURE);
      assert.strictEqual(wallet.windows.length, 1);
    }),
  );

  it.live("an answer and the end of its window in one turn: the answer is what counts", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes, after: (window) => window.leave() });
      const app = yield* wallet.page();
      yield* app.ask("eth_requestAccounts");
      for (let times = 0; times < 20; times++) {
        assert.strictEqual(yield* app.ask("eth_sendTransaction", PAYMENT), HASH);
      }
    }),
  );
});

describe("CoinbaseWallet: what it tells beside its answer", () => {
  it.live("a chain that is none is left out: the session is there at the next request", () =>
    Effect.gen(function* () {
      const chains = {
        mainnet: "https://nodes.example.com",
        8453: "https://nodes.example.com/8453",
      };
      const wallet = yield* scripted({
        answer: (heard) => ({ ...yes(heard)!, data: { chains } }),
      });
      const app = yield* wallet.page(store().layer);
      yield* app.ask("eth_requestAccounts");
      assert.deepStrictEqual(yield* app.ask("eth_accounts"), [wire.alice]);
    }),
  );

  for (const data of [null, "none", { chains: { 1: null } }, { chains: [], capabilities: "all" }]) {
    it.live(`${JSON.stringify(data)} does not hide the hash of a payment`, () =>
      Effect.gen(function* () {
        const wallet = yield* scripted({
          answer: (heard) => ({
            ...yes(heard)!,
            ...(heard.action.method === "eth_sendTransaction" && { data }),
          }),
        });
        const app = yield* wallet.page();
        yield* app.ask("eth_requestAccounts");
        assert.strictEqual(yield* app.ask("eth_sendTransaction", PAYMENT), HASH);
      }),
    );
  }
});
