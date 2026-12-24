import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Stream } from "effect";
import { Address } from "../../src/index.ts";
import type { CoinbaseWallet } from "../../src/coinbase.ts";
import { alice, bob, HASH, wire } from "../signer/wallet/scripted.ts";
import { codeOf, page, SIGNATURE, store, until, wallet } from "./app.ts";

const connected = Effect.fnUntraced(function* (...given: Parameters<typeof wallet>) {
  const coinbase = yield* wallet(...given);
  const app = yield* page(coinbase);
  assert.deepStrictEqual(yield* app.ask("eth_requestAccounts"), [wire.alice]);
  return { coinbase, app };
});

const hello = ["0x68656c6c6f", wire.alice];

describe("CoinbaseWallet: where a request is answered", () => {
  it.live("connecting opens one popup, and the account stays", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      assert.deepStrictEqual(yield* app.ask("eth_requestAccounts"), [wire.alice]);
      assert.deepStrictEqual(yield* app.ask("eth_accounts"), [wire.alice]);
      assert.strictEqual(yield* app.ask("eth_coinbase"), wire.alice);
      assert.strictEqual(yield* app.ask("eth_chainId"), "0x2105");
      assert.strictEqual(yield* app.ask("net_version"), "8453");
      assert.strictEqual(yield* coinbase.opened, 1);
      assert.deepStrictEqual(app.events, [["accountsChanged", [wire.alice]]]);
    }),
  );

  it.live("before connecting it has no account, and says so", () =>
    Effect.gen(function* () {
      const coinbase = yield* wallet();
      const app = yield* page(coinbase);
      assert.deepStrictEqual(yield* app.ask("eth_accounts"), []);
      assert.strictEqual(yield* app.ask("eth_chainId"), "0x2105");
      for (const method of [
        "eth_coinbase",
        "personal_sign",
        "eth_blockNumber",
        "wallet_getCallsStatus",
        "wallet_getCapabilities",
      ]) {
        assert.strictEqual(yield* codeOf(app.ask(method, hello)), 4100, method);
      }
      assert.strictEqual(yield* coinbase.opened, 0);
    }),
  );

  it.live("signing asks the person, each time in a popup", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      assert.strictEqual(yield* app.ask("personal_sign", hello), SIGNATURE);
      assert.strictEqual(yield* app.ask("personal_sign", hello), SIGNATURE);
      assert.strictEqual(yield* coinbase.opened, 3);
      const signed = (yield* coinbase.wallet.requests).filter((r) => r.method === "personal_sign");
      assert.deepStrictEqual(signed[0], { method: "personal_sign", params: hello });
    }),
  );

  it.live("two requests at once share one popup", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      const both = yield* Effect.all(
        [app.ask("personal_sign", hello), app.ask("personal_sign", hello)],
        {
          concurrency: "unbounded",
        },
      );
      assert.deepStrictEqual(both, [SIGNATURE, SIGNATURE]);
      assert.strictEqual(yield* coinbase.opened, 2);
    }),
  );

  it.live("a read goes to the node the wallet named, and opens nothing", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      assert.strictEqual(yield* app.ask("eth_blockNumber"), "0x10");
      assert.strictEqual(yield* codeOf(app.ask("wallet_getCallsStatus", ["0xfeed"])), 5730);
      assert.strictEqual(yield* coinbase.opened, 1);
    }),
  );

  it.live("what the wallet can do is known from its answer, by chain", () =>
    Effect.gen(function* () {
      const { app } = yield* connected();
      const atomic = { atomic: { status: "supported" } };
      const every = { "0x2105": atomic, "0x1": atomic };
      assert.deepStrictEqual(yield* app.ask("wallet_getCapabilities", [wire.alice]), every);
      assert.deepStrictEqual(yield* app.ask("wallet_getCapabilities", [wire.alice, ["0x1"]]), {
        "0x1": atomic,
      });
      assert.strictEqual(yield* codeOf(app.ask("wallet_getCapabilities", [wire.bob])), 4100);
      assert.strictEqual(yield* codeOf(app.ask("wallet_getCapabilities", ["alice"])), -32602);
    }),
  );

  it.live("a chain the wallet named is switched to here, another one asks the person", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      assert.isNull(yield* app.ask("wallet_switchEthereumChain", [{ chainId: "0x1" }]));
      assert.strictEqual(yield* app.ask("eth_chainId"), "0x1");
      assert.strictEqual(yield* coinbase.opened, 1);
      assert.deepStrictEqual(app.events.at(-1), ["chainChanged", "0x1"]);
      const unknown = app.ask("wallet_switchEthereumChain", [{ chainId: "0xa" }]);
      assert.strictEqual(yield* codeOf(unknown), 4902);
      assert.strictEqual(yield* coinbase.opened, 2);
      assert.strictEqual(yield* app.ask("eth_chainId"), "0x1");
    }),
  );

  it.live("a chain of the app can be chosen before connecting", () =>
    Effect.gen(function* () {
      const app = yield* page(yield* wallet());
      assert.isNull(yield* app.ask("wallet_switchEthereumChain", [{ chainId: "0x1" }]));
      yield* app.ask("eth_requestAccounts");
      assert.strictEqual(yield* app.ask("eth_chainId"), "0x1");
    }),
  );

  it.live("what the wallet cannot do is refused with 4200 before a popup opens", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      const transaction = { from: wire.alice, to: wire.bob, value: "0x1" };
      const refused: ReadonlyArray<readonly [string, ReadonlyArray<unknown>]> = [
        ["eth_sign", [wire.alice, "0x00"]],
        ["eth_signTypedData_v2", []],
        ["eth_subscribe", ["newHeads"]],
        ["eth_unsubscribe", ["0x1"]],
        ["eth_sendTransaction", [{ from: wire.alice, data: "0x6000" }]],
        ["eth_sendTransaction", [{ ...transaction, nonce: "0x1" }]],
        ["eth_sendTransaction", [{ ...transaction, gas: "0x5208" }]],
        ["eth_sendTransaction", [{ ...transaction, maxFeePerGas: "0x1" }]],
        ["eth_sendTransaction", [{ ...transaction, accessList: [] }]],
        ["wallet_sendCalls", [{ calls: [transaction, { data: "0x6000" }] }]],
      ];
      for (const [method, params] of refused) {
        assert.strictEqual(yield* codeOf(app.ask(method, params)), 4200, JSON.stringify(params));
      }
      assert.strictEqual(yield* coinbase.opened, 1);
      // a field left undefined is not set
      const plain = { ...transaction, gas: undefined };
      assert.strictEqual(yield* app.ask("eth_sendTransaction", [plain]), HASH);
    }),
  );

  it.live("wallet_connect gives the answer of the wallet, and connects", () =>
    Effect.gen(function* () {
      const app = yield* page(yield* wallet());
      assert.deepStrictEqual(yield* app.ask("wallet_connect", [{ version: "1" }]), {
        accounts: [{ address: wire.alice, capabilities: {} }],
      });
      assert.deepStrictEqual(yield* app.ask("eth_accounts"), [wire.alice]);
    }),
  );
});

describe("CoinbaseWallet: what the person and the wallet say no with", () => {
  it.live("a no is 4001", () =>
    Effect.gen(function* () {
      const { app } = yield* connected({ approve: ({ method }) => method !== "personal_sign" });
      assert.strictEqual(yield* codeOf(app.ask("personal_sign", hello)), 4001);
      assert.deepStrictEqual(yield* app.ask("eth_accounts"), [wire.alice]);
    }),
  );

  it.live("a popup that is closed is 4001, and the next request opens another", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected({ silent: ["personal_sign"] });
      const signing = yield* Effect.forkChild(codeOf(app.ask("personal_sign", hello)));
      while (!(yield* coinbase.wallet.requests).some((r) => r.method === "personal_sign")) {
        yield* Effect.sleep(1);
      }
      yield* coinbase.close;
      assert.strictEqual(yield* Fiber.join(signing), 4001);
      yield* coinbase.wallet.unlock;
      assert.strictEqual(yield* app.ask("personal_sign", hello), SIGNATURE);
      assert.strictEqual(yield* coinbase.opened, 3);
    }),
  );

  it.live("a wallet that forgot the page: the account is dropped, and connecting works again", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      yield* coinbase.forget;
      assert.strictEqual(yield* codeOf(app.ask("personal_sign", hello)), 4100);
      assert.deepStrictEqual(app.events.at(-1), ["accountsChanged", []]);
      assert.deepStrictEqual(yield* app.ask("eth_accounts"), []);
      assert.deepStrictEqual(yield* app.ask("eth_requestAccounts"), [wire.alice]);
    }),
  );

  it.live("disconnect gives up what waits, and an answer that comes later changes nothing", () =>
    Effect.gen(function* () {
      const kept = store();
      const coinbase = yield* wallet({ silent: ["eth_requestAccounts"] });
      const app = yield* page(coinbase, kept.layer);
      const connecting = yield* Effect.forkChild(codeOf(app.ask("eth_requestAccounts")));
      while ((yield* coinbase.wallet.requests).length === 0) yield* Effect.sleep(1);
      yield* app.disconnect;
      assert.strictEqual(yield* Fiber.join(connecting), 4001);
      yield* coinbase.wallet.unlock;
      yield* Effect.sleep(5);
      assert.deepStrictEqual(yield* app.ask("eth_accounts"), []);
      assert.strictEqual(kept.values.size, 0);
    }),
  );

  it.live("wallet_disconnect drops the account and the keys", () =>
    Effect.gen(function* () {
      const kept = store();
      const app = yield* page(yield* wallet(), kept.layer);
      yield* app.ask("eth_requestAccounts");
      assert.deepStrictEqual([...kept.values.keys()], ["coinbase/keys.coinbase.com"]);
      assert.isNull(yield* app.ask("wallet_disconnect"));
      assert.deepStrictEqual(yield* app.ask("eth_accounts"), []);
      assert.strictEqual(kept.values.size, 0);
      assert.deepStrictEqual(app.events, [
        ["accountsChanged", [wire.alice]],
        ["accountsChanged", []],
      ]);
    }),
  );
});

describe("CoinbaseWallet.blocked", () => {
  /** What a page shows for a blocked popup, and every value it was given. */
  const showing = Effect.fnUntraced(function* (app: Effect.Success<ReturnType<typeof page>>) {
    const seen: Array<CoinbaseWallet.Blocked | undefined> = [];
    const fiber = yield* Effect.forkChild(
      Stream.runForEach(app.blocked, (blocked) => Effect.sync(() => void seen.push(blocked))),
    );
    yield* until(() => seen.length > 0);
    return { seen, fiber };
  });

  it.live("nobody shows it: the request fails at once", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      yield* coinbase.block(true);
      const refused = yield* Effect.flip(app.ask("personal_sign", hello));
      assert.strictEqual(refused.code, -32603);
      assert.include(refused.message, "The browser blocked the popup");
      yield* coinbase.block(false);
      assert.strictEqual(yield* app.ask("personal_sign", hello), SIGNATURE);
    }),
  );

  it.live("somebody shows it: the request waits for the click, and goes on", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      const { seen } = yield* showing(app);
      yield* coinbase.block(true);
      const signing = yield* Effect.forkChild(app.ask("personal_sign", hello));
      const another = yield* Effect.forkChild(app.ask("personal_sign", hello));
      yield* until(() => seen.length === 2);
      assert.strictEqual(seen[1]?.method, "personal_sign");
      // still blocked: it waits on
      yield* seen[1]!.open;
      assert.strictEqual(yield* coinbase.opened, 1);
      yield* coinbase.block(false);
      yield* seen[1]!.open;
      assert.strictEqual(yield* Fiber.join(signing), SIGNATURE);
      assert.strictEqual(yield* Fiber.join(another), SIGNATURE);
      yield* until(() => seen.length === 3);
      assert.isUndefined(seen[2]);
      // the button of a request that is over opens nothing
      const opened = yield* coinbase.opened;
      yield* seen[1]!.open;
      assert.strictEqual(yield* coinbase.opened, opened);
    }),
  );

  it.live("cancel is a no: 4001", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      const { seen } = yield* showing(app);
      yield* coinbase.block(true);
      const signing = yield* Effect.forkChild(codeOf(app.ask("personal_sign", hello)));
      yield* until(() => seen.length === 2);
      yield* seen[1]!.cancel;
      assert.strictEqual(yield* Fiber.join(signing), 4001);
    }),
  );

  it.live("whoever showed it is gone: the request fails", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      const { fiber, seen } = yield* showing(app);
      yield* coinbase.block(true);
      const signing = yield* Effect.forkChild(codeOf(app.ask("personal_sign", hello)));
      yield* until(() => seen.length === 2);
      yield* Fiber.interrupt(fiber);
      assert.strictEqual(yield* Fiber.join(signing), -32603);
    }),
  );
});

describe("CoinbaseWallet: the store", () => {
  it.live("a reload is answered from it, with no popup", () =>
    Effect.gen(function* () {
      const kept = store();
      const coinbase = yield* wallet();
      const before = yield* Effect.scoped(
        Effect.gen(function* () {
          const app = yield* page(coinbase, kept.layer);
          yield* app.ask("eth_requestAccounts");
          yield* app.ask("wallet_switchEthereumChain", [{ chainId: "0x1" }]);
          return yield* coinbase.opened;
        }),
      );
      const app = yield* page(coinbase, kept.layer);
      assert.deepStrictEqual(yield* app.ask("eth_accounts"), [wire.alice]);
      assert.strictEqual(yield* app.ask("eth_chainId"), "0x1");
      assert.strictEqual(yield* app.ask("eth_blockNumber"), "0x10");
      assert.strictEqual(yield* coinbase.opened, before);
      // the keys are the same: the wallet knows this page
      assert.strictEqual(yield* app.ask("personal_sign", hello), SIGNATURE);
    }),
  );

  it.live("two tabs see one account, and what one drops is gone in the other", () =>
    Effect.gen(function* () {
      const kept = store();
      const coinbase = yield* wallet();
      const [one, other] = [yield* page(coinbase, kept.layer), yield* page(coinbase, kept.layer)];
      yield* one.ask("eth_requestAccounts");
      assert.deepStrictEqual(yield* other.ask("eth_accounts"), [wire.alice]);
      assert.strictEqual(yield* other.ask("personal_sign", hello), SIGNATURE);
      yield* other.disconnect;
      assert.deepStrictEqual(yield* one.ask("eth_accounts"), []);
      assert.deepStrictEqual(one.events.at(-1), ["accountsChanged", []]);
    }),
  );

  it.live("a tab that was disconnected in another one does not leave its popup open", () =>
    Effect.gen(function* () {
      const kept = store();
      const coinbase = yield* wallet();
      const [one, other] = [yield* page(coinbase, kept.layer), yield* page(coinbase, kept.layer)];
      yield* one.ask("eth_requestAccounts");
      yield* other.disconnect;
      assert.strictEqual(yield* codeOf(one.ask("personal_sign", hello)), 4100);
      const { length } = yield* coinbase.wallet.requests;
      yield* one.ask("eth_requestAccounts");
      assert.isAbove((yield* coinbase.wallet.requests).length, length);
    }),
  );

  it.live("what it has that is no session is as nothing", () =>
    Effect.gen(function* () {
      const kept = store();
      kept.values.set("coinbase/keys.coinbase.com", `{"accounts":"none"}`);
      const app = yield* page(yield* wallet(), kept.layer);
      assert.deepStrictEqual(yield* app.ask("eth_accounts"), []);
      assert.deepStrictEqual(yield* app.ask("eth_requestAccounts"), [wire.alice]);
    }),
  );

  it.live("an account that changed in the wallet is the one of the next connection", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      yield* coinbase.wallet.setAccounts([bob]);
      yield* app.disconnect;
      assert.deepStrictEqual(yield* app.ask("eth_requestAccounts"), [Address.checksum(bob)]);
      assert.notStrictEqual(alice, bob);
    }),
  );
});
