/** What the page believes of a wallet whose words a test writes, and what it says of a payment. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Option, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import type { CoinbaseWallet } from "../../src/coinbase.ts";
import * as Http from "../ens/fakeHttp.ts";
import { HASH, wire } from "../signer/wallet/scripted.ts";
import { SIGNATURE, store, until } from "./app.ts";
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

/** The page waits for a click: what it shows for it. */
const button = (app: Pick<CoinbaseWallet.CoinbaseWallet["Service"], "blocked">) =>
  app.blocked.pipe(Stream.filter(Option.isSome), Stream.runHead, Effect.map(Option.getOrThrow));

describe("CoinbaseWallet: a second request for one click", { concurrent: true }, () => {
  type Asked = readonly [method: string, params?: unknown];
  const connect: Asked = ["eth_requestAccounts"];
  const sign: Asked = ["personal_sign", HELLO];
  const pay: Asked = ["eth_sendTransaction", PAYMENT];
  const both: ReadonlyArray<readonly [string, Asked, Asked]> = [
    ["connect, then sign", connect, sign],
    ["connect, then pay", connect, pay],
    ["approve, then deposit", pay, pay],
  ];
  for (const [what, first, second] of both) {
    it.effect(`${what}: one window`, () =>
      Effect.gen(function* () {
        const wallet = yield* scripted({ answer: yes });
        const app = yield* wallet.page();
        if (first !== connect) {
          yield* app.ask(...connect);
          yield* TestClock.adjust("200 millis");
        }
        const { length } = wallet.windows;
        yield* app.ask(...first);
        wallet.browser.blocks = true; // the first window used the click up
        yield* app.ask(...second);
        assert.strictEqual(wallet.windows.length, length + 1);
      }),
    );
  }

  it.effect("two payments at once: one window", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes });
      const app = yield* wallet.page();
      yield* app.ask(...connect);
      yield* TestClock.adjust("200 millis");
      const paying = yield* Effect.forkChild(app.ask(...pay), { startImmediately: true });
      wallet.browser.blocks = true;
      assert.strictEqual(yield* app.ask(...pay), HASH);
      assert.strictEqual(yield* Fiber.join(paying), HASH);
      assert.strictEqual(wallet.windows.length, 2);
    }),
  );

  for (const [gap, windows] of [
    [0, 1],
    [100, 1],
    [140, 1],
    [170, 2],
    [210, 2],
    [400, 2],
  ] as const) {
    it.effect(`${gap} ms after the answer: ${windows === 1 ? "the same window" : "a click"}`, () =>
      Effect.gen(function* () {
        const wallet = yield* scripted({ answer: yes });
        const app = yield* wallet.page();
        yield* app.ask(...connect);
        yield* TestClock.adjust(gap);
        wallet.browser.blocks = true;
        const shown = yield* Effect.forkChild(button(app), { startImmediately: true });
        const paying = yield* Effect.forkChild(app.ask(...pay), { startImmediately: true });
        if (windows === 2) {
          yield* TestClock.adjust("50 millis");
          const { value } = yield* Fiber.join(shown);
          // connecting is all it was asked
          assert.strictEqual(wallet.heard.length, 1);
          wallet.browser.blocks = false;
          yield* value.open;
        }
        assert.strictEqual(yield* Fiber.join(paying), HASH);
        assert.strictEqual(wallet.windows.length, windows);
      }),
    );
  }

  it.effect("in a click, past that time: a window of its own", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes });
      const app = yield* wallet.page();
      yield* app.ask(...connect);
      yield* TestClock.adjust("170 millis");
      assert.strictEqual(yield* app.ask(...pay), HASH);
      assert.strictEqual(wallet.windows.length, 2);
      assert.isTrue(wallet.windows[0]!.closed);
    }),
  );

  it.effect("a window that stays open is used again, after a second", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes, stays: "1 hour" });
      const app = yield* wallet.page();
      yield* app.ask(...connect);
      yield* TestClock.adjust("170 millis");
      wallet.browser.blocks = true;
      const signing = yield* Effect.forkChild(app.ask(...sign), { startImmediately: true });
      yield* TestClock.adjust("999 millis");
      assert.strictEqual(wallet.heard.length, 1);
      yield* TestClock.adjust("1 millis");
      assert.strictEqual(yield* Fiber.join(signing), SIGNATURE);
      assert.strictEqual(wallet.windows.length, 1);
    }),
  );

  for (const [how, [method, params], code] of [
    ["disconnect", pay, 4001],
    ["cancel", sign, 4001],
    ["the end of the layer", pay, 4900],
  ] as const) {
    it.effect(`${how}, while ${method} waits for the first window to go: nothing is asked`, () =>
      Effect.gen(function* () {
        const wallet = yield* scripted({ answer: yes });
        const scope = yield* Scope.make();
        const app = yield* Scope.provide(wallet.page(), scope);
        yield* app.ask(...connect);
        yield* TestClock.adjust("170 millis");
        wallet.browser.blocks = true;
        const asking = yield* Effect.forkChild(Effect.flip(app.ask(method, params)), {
          startImmediately: true,
        });
        yield* TestClock.adjust("1 millis");
        // the click on the button of the app that says so: a window would open
        wallet.browser.blocks = false;
        if (how === "disconnect") yield* app.disconnect;
        else if (how === "cancel") yield* app.cancel;
        else yield* Scope.close(scope, Exit.void);
        const error = yield* Fiber.join(asking);
        assert.strictEqual(error.code, code);
        if (how === "disconnect") assert.deepStrictEqual(error.data, { sent: false });
        assert.strictEqual(wallet.windows.length, 1);
        assert.strictEqual(wallet.heard.length, 1);
      }),
    );
  }

  it.live("an answer and the end of its window in one turn: the answer is what counts", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes, after: (window) => window.leave() });
      const app = yield* wallet.page();
      yield* app.ask(...connect);
      for (let times = 0; times < 20; times++) assert.strictEqual(yield* app.ask(...pay), HASH);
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

describe("CoinbaseWallet: the nodes it named", () => {
  const BASE = "https://nodes.example.com/8453";
  for (const [chains, asked] of [
    [{}, BASE],
    [{ 1: "https://nodes.example.com/1" }, BASE],
    [{ 8453: null }, BASE],
    [{ base: "https://nodes.example.com/new" }, BASE],
    [{ 8453: "https://nodes.example.com/new" }, "https://nodes.example.com/new"],
  ] as const) {
    it.live(`${JSON.stringify(chains)} beside an answer: Base is read at ${asked}`, () =>
      Effect.gen(function* () {
        const wallet = yield* scripted({
          answer: (heard) => ({
            ...yes(heard)!,
            data: { chains: heard.action.method === "wallet_connect" ? { 8453: BASE } : chains },
          }),
        });
        const http = Http.make(({ body }) =>
          Http.json({ jsonrpc: "2.0", id: (body as { readonly id: unknown }).id, result: "0x10" }),
        );
        const app = yield* wallet.page(store().layer, http);
        yield* app.ask("eth_requestAccounts");
        yield* app.ask("personal_sign", HELLO);
        assert.strictEqual(yield* app.ask("eth_blockNumber"), "0x10");
        assert.deepStrictEqual(
          http.requests.map(({ url }) => url),
          [asked],
        );
      }),
    );
  }
});

describe("CoinbaseWallet: a payment the wallet was not asked for", () => {
  const NOT_SENT = { sent: false };

  it.live("keys that do not fit: nothing was sent", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes });
      const kept = store();
      const app = yield* wallet.page(kept.layer);
      yield* app.ask("eth_requestAccounts");
      const [[key, session]] = [...kept.values] as [[string, string]];
      kept.values.set(key, JSON.stringify({ ...JSON.parse(session), wallet: "30" }));
      const error = yield* Effect.flip(app.ask("eth_sendTransaction", PAYMENT));
      assert.include(error.message, "do not fit together");
      assert.deepStrictEqual(error.data, NOT_SENT);
    }),
  );

  it.live("what cannot be written as JSON: nothing was sent", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes });
      const app = yield* wallet.page();
      yield* app.ask("eth_requestAccounts");
      const error = yield* Effect.flip(
        app.ask("eth_sendTransaction", [{ ...PAYMENT[0], value: 1n }]),
      );
      assert.deepStrictEqual(error.data, NOT_SENT);
    }),
  );

  it.live("the app lets go of the wallet: nothing was sent, unless it was asked", () =>
    Effect.gen(function* () {
      for (const where of ["the store is read", "the window loads", "the person is asked"]) {
        const reads = where === "the store is read";
        const reached = where === "the person is asked";
        const wallet = yield* scripted({
          answer: (heard) =>
            heard.action.method === "eth_sendTransaction" ? undefined : yes(heard),
        });
        let reading = false;
        let slow = false;
        const kept = store(
          Effect.suspend(() => {
            reading = slow;
            return slow ? Effect.never : Effect.void;
          }),
        );
        const scope = yield* Scope.make();
        const app = yield* Scope.provide(wallet.page(kept.layer), scope);
        yield* app.ask("eth_requestAccounts");
        yield* until(() => wallet.windows[0]!.closed);
        // a store that takes its time, or a window that is open and still loads
        slow = reads;
        wallet.browser.loads = reached;
        const paying = yield* Effect.forkChild(
          Effect.flip(app.ask("eth_sendTransaction", PAYMENT)),
          { startImmediately: true },
        );
        yield* until(() =>
          reads ? reading : reached ? wallet.heard.length === 2 : wallet.windows.length === 2,
        );
        yield* Scope.close(scope, Exit.void);
        const { code, data, message } = yield* Fiber.join(paying);
        assert.strictEqual(message.includes("may be on its way"), reached, where);
        assert.deepStrictEqual(data, reached ? undefined : NOT_SENT, where);
        assert.strictEqual(code, reached ? -32603 : 4900, where);
      }
    }),
  );

  it.live("a wallet the app has let go of is asked nothing: nothing was sent", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes });
      const scope = yield* Scope.make();
      const app = yield* Scope.provide(wallet.page(), scope);
      yield* app.ask("eth_requestAccounts");
      yield* Scope.close(scope, Exit.void);
      const { length } = wallet.windows;
      const { code, data } = yield* Effect.flip(app.ask("eth_sendTransaction", PAYMENT));
      assert.deepStrictEqual([code, data], [4900, NOT_SENT]);
      assert.strictEqual(wallet.windows.length, length);
    }),
  );
});

describe("CoinbaseWallet: the chain of a request", () => {
  it.live("is the one the page was told, whatever another tab does meanwhile", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes });
      const kept = store();
      const [app, other] = [yield* wallet.page(kept.layer), yield* wallet.page(kept.layer)];
      yield* app.ask("eth_requestAccounts");
      assert.strictEqual(yield* app.ask("eth_chainId"), "0x2105");
      yield* other.ask("wallet_switchEthereumChain", [{ chainId: "0x1" }]);
      yield* app.ask("eth_sendTransaction", PAYMENT);
      assert.strictEqual(wallet.heard.at(-1)!.chainId, 8453);
    }),
  );

  it.live("is the one it names, when it names one", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes });
      const app = yield* wallet.page();
      yield* app.ask("eth_requestAccounts");
      yield* app.ask("eth_sendTransaction", [{ ...PAYMENT[0], chainId: "0x1" }]);
      assert.strictEqual(wallet.heard.at(-1)!.chainId, 1);
      yield* app.ask("wallet_sendCalls", [{ chainId: "0x1", calls: PAYMENT }]);
      assert.strictEqual(wallet.heard.at(-1)!.chainId, 1);
      assert.strictEqual(yield* app.ask("eth_chainId"), "0x2105");
    }),
  );

  const status = { version: "2.0.0", id: "0xba7c", chainId: "0x2105", status: 100 };

  /** The nodes the wallet names: that of Base knows the batch, the other one answers `error`. */
  const nodes = (error = { code: 5730, message: "Unknown bundle id" }) =>
    Http.make(({ body, url }) => {
      const { id } = body as { readonly id: unknown };
      return Http.json({
        jsonrpc: "2.0",
        id,
        ...(url.endsWith("/base") ? { result: status } : { error }),
      });
    });

  it.live("a batch is asked of the node of its chain, once the page is on another one", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes });
      const http = nodes();
      const kept = store();
      const app = yield* wallet.page(kept.layer, http);
      yield* app.ask("eth_requestAccounts");
      yield* app.ask("wallet_sendCalls", [{ chainId: "0x2105", calls: PAYMENT }]);
      yield* app.ask("wallet_switchEthereumChain", [{ chainId: "0x1" }]);
      assert.deepStrictEqual(yield* app.ask("wallet_getCallsStatus", ["0xba7c"]), status);
      assert.strictEqual(http.requests.length, 1);
      // a page that was loaded again does not know where it was sent
      const again = yield* wallet.page(kept.layer, http);
      assert.deepStrictEqual(yield* again.ask("wallet_getCallsStatus", ["0xba7c"]), status);
      assert.strictEqual(http.requests.length, 3);
      // a read is on the chain of the page
      yield* Effect.flip(app.ask("eth_blockNumber"));
      assert.isTrue(http.requests.at(-1)!.url.endsWith("/mainnet"));
    }),
  );

  it.live("so is one whose window closed before it answered, by the id the app gave it", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({
        answer: (heard) => (heard.action.method === "wallet_sendCalls" ? undefined : yes(heard)),
      });
      const http = nodes();
      const app = yield* wallet.page(store().layer, http);
      yield* app.ask("eth_requestAccounts");
      const batch = [{ id: "0xba7c", chainId: "0x2105", calls: PAYMENT }];
      const paying = yield* Effect.forkChild(Effect.flip(app.ask("wallet_sendCalls", batch)));
      yield* until(() => wallet.heard.length === 2);
      wallet.windows.at(-1)!.leave();
      assert.include((yield* Fiber.join(paying)).message, "may be on its way");
      yield* app.ask("wallet_switchEthereumChain", [{ chainId: "0x1" }]);
      assert.deepStrictEqual(yield* app.ask("wallet_getCallsStatus", ["0xba7c"]), status);
      assert.strictEqual(http.requests.length, 1);
    }),
  );

  it.live("a node that fails is not one that does not know the batch: no other is asked", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes });
      const http = nodes({ code: -32000, message: "Not now" });
      const kept = store();
      const before = yield* wallet.page(kept.layer, http);
      yield* before.ask("eth_requestAccounts");
      yield* before.ask("wallet_switchEthereumChain", [{ chainId: "0x1" }]);
      const app = yield* wallet.page(kept.layer, http);
      const error = yield* Effect.flip(app.ask("wallet_getCallsStatus", ["0xba7c"]));
      assert.strictEqual(error.code, -32000);
      assert.strictEqual(http.requests.length, 1);
    }),
  );
});

describe("CoinbaseWallet.blocked: what the person reads", { concurrent: true }, () => {
  it.live("a click that opens nothing changes the message, once", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes });
      const app = yield* wallet.page();
      const seen: Array<CoinbaseWallet.Blocked | undefined> = [];
      yield* Effect.forkChild(
        Stream.runForEach(app.blocked, (blocked) =>
          Effect.sync(() => void seen.push(Option.getOrUndefined(blocked))),
        ),
      );
      yield* until(() => seen.length === 1);
      wallet.browser.blocks = true;
      const connecting = yield* Effect.forkChild(app.ask("eth_requestAccounts"));
      yield* until(() => seen.length === 2);
      wallet.browser.clicked = true;
      yield* seen[1]!.open;
      yield* until(() => seen.length === 3);
      yield* seen[2]!.open;
      yield* Effect.sleep(5);
      const said = seen.map((blocked) => blocked?.message);
      assert.deepStrictEqual(said, [undefined, "Not now", "Not here"]);
      // allowed by now
      wallet.browser.blocks = false;
      yield* seen[2]!.open;
      assert.deepStrictEqual(yield* Fiber.join(connecting), [wire.alice]);
    }),
  );

  it.effect("with nobody to show it, the failure says the same", () =>
    Effect.gen(function* () {
      const wallet = yield* scripted({ answer: yes });
      const app = yield* wallet.page();
      Object.assign(wallet.browser, { blocks: true, clicked: true });
      const connecting = yield* Effect.forkChild(Effect.flip(app.ask("eth_requestAccounts")), {
        startImmediately: true,
      });
      yield* TestClock.adjust("1 second");
      assert.strictEqual((yield* Fiber.join(connecting)).message, "Not here");
    }),
  );
});
