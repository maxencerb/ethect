import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Option, Schedule, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Address, Connection, Wallets } from "../../src/index.ts";
import { CoinbaseWallet } from "../../src/coinbase.ts";
import { dated } from "../harness/dated.ts";
import { alice, bob, HASH, wire } from "../signer/wallet/scripted.ts";
import { codeOf, page, SIGNATURE, store, until, wallet, watched } from "./app.ts";
import { connects, scripted } from "./scripted.ts";

/** An app that is connected, and whose popup has closed since. */
const connected = Effect.fnUntraced(function* (...given: Parameters<typeof wallet>) {
  const coinbase = yield* wallet(...given);
  const app = yield* page(coinbase);
  assert.deepStrictEqual(yield* app.ask("eth_requestAccounts"), [wire.alice]);
  yield* coinbase.close;
  return { coinbase, app };
});

const hello = ["0x68656c6c6f", wire.alice];
const payment = { from: wire.alice, to: wire.bob, value: "0x1" };

/** A store, and what happens while the next request reads it: `meanwhile` says it. */
const interrupted = () => {
  let next = Effect.void;
  const { layer } = store(
    Effect.suspend(() => {
      const now = next;
      next = Effect.void;
      return now;
    }),
  );
  return { layer, meanwhile: (runs: Effect.Effect<void>) => void (next = runs) };
};

/**
 * An app that is connected, and whose popup is still open. After `leaves`, it closes itself while
 * the next request reads the store.
 */
const leaving = Effect.fnUntraced(function* () {
  const coinbase = yield* wallet();
  const { layer, meanwhile } = interrupted();
  const app = yield* page(coinbase, layer);
  yield* app.ask("eth_requestAccounts");
  return { app, coinbase, meanwhile, leaves: () => meanwhile(coinbase.close) };
});

/** Waits until the wallet shows the person a request for `method`. */
const asked = (coinbase: Effect.Success<ReturnType<typeof wallet>>, method: string) =>
  coinbase.wallet.requests.pipe(
    Effect.tap(Effect.sleep(1)),
    Effect.repeat({ until: (all) => all.some((request) => request.method === method) }),
  );

/** How many times the wallet was asked for `method`. */
const times = (coinbase: Effect.Success<ReturnType<typeof wallet>>, method: string) =>
  Effect.map(
    coinbase.wallet.requests,
    (all) => all.filter((request) => request.method === method).length,
  );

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

  it.effect("signing asks the person, in the popup that has just answered if there is one", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      assert.strictEqual(yield* app.ask("personal_sign", hello), SIGNATURE);
      assert.strictEqual(yield* app.ask("personal_sign", hello), SIGNATURE);
      assert.strictEqual(yield* coinbase.opened, 2);
      yield* TestClock.adjust("200 millis");
      assert.strictEqual(yield* app.ask("personal_sign", hello), SIGNATURE);
      assert.strictEqual(yield* coinbase.opened, 3);
      const signed = (yield* coinbase.wallet.requests).filter((r) => r.method === "personal_sign");
      assert.deepStrictEqual(signed[0], { method: "personal_sign", params: hello });
    }),
  );

  it.effect("a popup that closes itself before the request is ready: another one opens", () =>
    Effect.gen(function* () {
      const { app, coinbase, leaves } = yield* leaving();
      for (const [method, params, answer] of [
        ["personal_sign", hello, SIGNATURE],
        ["eth_sendTransaction", [payment], HASH],
      ] as const) {
        const opened = yield* coinbase.opened;
        leaves();
        assert.strictEqual(yield* app.ask(method, params), answer);
        assert.strictEqual(yield* coinbase.opened, opened + 1);
        assert.strictEqual(yield* times(coinbase, method), 1);
      }
    }),
  );

  it.effect("a popup that has just answered is asked again, whatever becomes of the date", () =>
    Effect.gen(function* () {
      for (const moved of [3_600_000, -3_600_000]) {
        let by = 0;
        const { app, coinbase } = yield* leaving().pipe(dated(() => by));
        by = moved;
        // the wallet keeps its popup for a moment, and the browser would refuse another one
        assert.strictEqual(yield* app.ask("personal_sign", hello), SIGNATURE);
        assert.strictEqual(yield* coinbase.opened, 1);
        // and once that moment is over it is not asked any more
        yield* TestClock.adjust(200);
        assert.strictEqual(yield* app.ask("personal_sign", hello), SIGNATURE);
        assert.strictEqual(yield* coinbase.opened, 2);
      }
    }),
  );

  it.effect("a popup that is gone without a word: another one opens", () =>
    Effect.gen(function* () {
      const { page, windows } = yield* scripted({
        answer: ({ action }) => ({
          result: action.method === "personal_sign" ? { value: SIGNATURE } : connects,
        }),
      });
      const { layer, meanwhile } = interrupted();
      const app = yield* page(layer);
      yield* app.ask("eth_requestAccounts");
      meanwhile(Effect.sync(() => void (windows[0]!.closed = true)));
      assert.strictEqual(yield* app.ask("personal_sign", hello), SIGNATURE);
      assert.strictEqual(windows.length, 2);
    }),
  );

  it.effect("given up before it is asked in the popup that is open: 4001, and no other opens", () =>
    Effect.gen(function* () {
      const { app, coinbase, meanwhile } = yield* leaving();
      meanwhile(app.cancel);
      const refused = yield* Effect.flip(app.ask("personal_sign", hello));
      assert.strictEqual(refused.code, 4001);
      assert.include(refused.message, "gave the request up");
      assert.strictEqual(yield* coinbase.opened, 1);
    }),
  );

  it.live("closed as the page and the wallet agree on their keys: 4001, and no other opens", () =>
    Effect.gen(function* () {
      const coinbase = yield* wallet();
      const app = yield* page(watched(coinbase, () => Effect.runSync(coinbase.close)));
      const refused = yield* Effect.flip(app.ask("eth_requestAccounts"));
      assert.strictEqual(refused.code, 4001);
      assert.strictEqual(yield* coinbase.opened, 1);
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

  it.live("what the wallet can do on every chain, `0x0` (EIP-5792), is in each answer", () =>
    Effect.gen(function* () {
      const kept = store();
      const coinbase = yield* wallet();
      yield* Effect.scoped(
        Effect.flatMap(page(coinbase, kept.layer), (app) => app.ask("eth_requestAccounts")),
      );
      const [[key, session]] = [...kept.values] as [[string, string]];
      const every = { paymasterService: { supported: true } };
      const own = { atomic: { status: "supported" } };
      const capabilities = { "0x0": every, "0x1": own, "0x2105": own };
      kept.values.set(key, JSON.stringify({ ...JSON.parse(session), capabilities }));
      const app = yield* page(coinbase, kept.layer);
      const said = (...chains: ReadonlyArray<string>) =>
        app.ask("wallet_getCapabilities", [wire.alice, ...(chains.length === 0 ? [] : [chains])]);
      assert.deepStrictEqual(yield* said(), capabilities);
      assert.deepStrictEqual(yield* said("0x1"), { "0x0": every, "0x1": own });
      // a chain it does not have is left out, and what holds on every chain is not
      assert.deepStrictEqual(yield* said("0xa"), { "0x0": every });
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
      const { app } = yield* connected({
        approve: ({ method }) => Effect.succeed(method !== "personal_sign"),
      });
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

  for (const [method, params] of [
    ["eth_sendTransaction", [{ from: wire.alice, to: wire.bob, value: "0x1" }]],
    ["wallet_sendCalls", [{ version: "2.0.0", from: wire.alice, chainId: "0x1", calls: [] }]],
  ] as const) {
    it.live(`${method}: once the wallet was asked, a popup that closes is no refusal`, () =>
      Effect.gen(function* () {
        const { app, coinbase } = yield* connected({ silent: [method] });
        const pay = Effect.flip(app.ask(method, params));
        // the page still says who it is: the wallet was not asked
        const early = yield* Effect.sync(() => {
          const paying = Effect.runFork(pay);
          Effect.runSync(coinbase.close);
          return paying;
        });
        assert.strictEqual((yield* Fiber.join(early)).code, 4001);
        assert.isFalse((yield* coinbase.wallet.requests).some((asked) => asked.method === method));

        for (const [leave, why] of [
          [coinbase.close, "The window of Coinbase Wallet was closed before it answered"],
          [app.disconnect, "The app gave the request up before the wallet answered"],
        ] as const) {
          yield* app.ask("eth_requestAccounts");
          const { length } = yield* coinbase.wallet.requests;
          const paying = yield* Effect.forkChild(pay);
          yield* coinbase.wallet.requests.pipe(
            Effect.repeat({
              until: (all) => all.slice(length).some((asked) => asked.method === method),
              schedule: Schedule.spaced(1),
            }),
          );
          yield* leave;
          assert.deepStrictEqual(yield* Fiber.join(paying), {
            code: -32603,
            message: `${why}. If you approved the payment, it may be on its way`,
            data: undefined,
          });
        }
      }),
    );
  }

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

describe("CoinbaseWallet: a connection asked twice, or given up", () => {
  it.live("the same one twice at once is one request, and both get the account", () =>
    Effect.gen(function* () {
      const coinbase = yield* wallet({ silent: ["eth_requestAccounts"] });
      const app = yield* page(coinbase);
      const both = yield* Effect.forkChild(
        Effect.all([app.ask("eth_requestAccounts"), app.ask("eth_requestAccounts", [])], {
          concurrency: "unbounded",
        }),
      );
      yield* asked(coinbase, "eth_requestAccounts");
      yield* Effect.sleep(5);
      yield* coinbase.wallet.unlock;
      assert.deepStrictEqual(yield* Fiber.join(both), [[wire.alice], [wire.alice]]);
      assert.strictEqual(yield* times(coinbase, "eth_requestAccounts"), 1);
      assert.strictEqual(yield* coinbase.opened, 1);
    }),
  );

  it.live("two that differ are two requests in one popup, under the same keys", () =>
    Effect.gen(function* () {
      const kept = store();
      const coinbase = yield* wallet({ silent: ["eth_requestAccounts"] });
      const app = yield* page(coinbase, kept.layer);
      const both = yield* Effect.forkChild(
        Effect.all(
          [app.ask("eth_requestAccounts"), app.ask("wallet_connect", [{ version: "1" }])],
          { concurrency: "unbounded" },
        ),
      );
      yield* times(coinbase, "eth_requestAccounts").pipe(
        Effect.tap(Effect.sleep(1)),
        Effect.repeat({ until: (count) => count === 2 }),
      );
      yield* coinbase.wallet.unlock;
      const [accounts, answer] = yield* Fiber.join(both);
      assert.strictEqual(yield* coinbase.opened, 1);
      assert.deepStrictEqual(accounts, [wire.alice]);
      assert.deepStrictEqual(answer, { accounts: [{ address: wire.alice, capabilities: {} }] });
      assert.strictEqual(yield* app.ask("personal_sign", hello), SIGNATURE);
    }),
  );

  it.live("cancel closes the popup, and what the person approves then changes nothing", () =>
    Effect.gen(function* () {
      const kept = store();
      const coinbase = watched(yield* wallet({ silent: ["eth_requestAccounts"] }));
      const app = yield* page(coinbase, kept.layer);
      const connecting = yield* Effect.forkChild(codeOf(app.ask("eth_requestAccounts")));
      yield* asked(coinbase, "eth_requestAccounts");
      // asked again in the same turn, before the first one knows: it is a request of its own
      const again = yield* Effect.sync(() => {
        Effect.runSync(app.cancel);
        assert.deepStrictEqual(coinbase.windows, [{ closed: true }]);
        return Effect.runFork(app.ask("eth_requestAccounts"));
      });
      assert.strictEqual(yield* Fiber.join(connecting), 4001);
      assert.strictEqual(coinbase.windows.length, 2);
      assert.deepStrictEqual(yield* app.ask("eth_accounts"), []);
      yield* coinbase.wallet.unlock;
      assert.deepStrictEqual(yield* Fiber.join(again), [wire.alice]);
    }),
  );

  it.live("given up before the wallet was asked: the next one is a request of its own", () =>
    Effect.gen(function* () {
      const coinbase = watched(yield* wallet());
      const app = yield* page(coinbase);
      // all in one turn: the page is still making its keys when it is told to give up
      const [first, second] = yield* Effect.sync(() => {
        const first = Effect.runFork(codeOf(app.ask("eth_requestAccounts")));
        Effect.runSync(app.cancel);
        return [first, Effect.runFork(app.ask("eth_requestAccounts"))] as const;
      });
      assert.strictEqual(yield* Fiber.join(first), 4001);
      assert.deepStrictEqual(yield* Fiber.join(second), [wire.alice]);
      assert.deepStrictEqual(coinbase.windows, [{ closed: true }, { closed: false }]);
    }),
  );

  it.live("cancel closes the popup of a signature, and leaves the account and a transaction", () =>
    Effect.gen(function* () {
      const coinbase = watched(
        yield* wallet({ silent: ["personal_sign", "eth_signTypedData_v4", "eth_sendTransaction"] }),
      );
      const app = yield* page(coinbase);
      yield* app.ask("eth_requestAccounts");
      yield* coinbase.close;
      for (const [method, params] of [
        ["personal_sign", hello],
        ["eth_signTypedData_v4", [wire.alice, "{}"]],
      ] as const) {
        const signing = yield* Effect.forkChild(codeOf(app.ask(method, params)));
        yield* asked(coinbase, method);
        yield* app.cancel;
        assert.strictEqual(yield* Fiber.join(signing), 4001);
      }
      assert.deepStrictEqual(
        coinbase.windows.map(({ closed }) => closed),
        [true, true, true],
      );
      assert.deepStrictEqual(yield* app.ask("eth_accounts"), [wire.alice]);

      const paying = yield* Effect.forkChild(
        app.ask("eth_sendTransaction", [{ from: wire.alice, to: wire.bob, value: "0x1" }]),
      );
      yield* asked(coinbase, "eth_sendTransaction");
      yield* app.cancel;
      assert.isFalse(coinbase.windows[3]!.closed);
      // a sign-in that waits beside it is given up, and changes nothing once it is answered
      const site = { domain: "localhost", uri: "https://localhost" };
      const signIn = { ...site, nonce: "32891756", chainId: "0x1" };
      const params = [{ version: "1", capabilities: { signInWithEthereum: signIn } }];
      const connecting = yield* Effect.forkChild(codeOf(app.ask("wallet_connect", params)));
      yield* coinbase.wallet.requests.pipe(
        Effect.tap(Effect.sleep(1)),
        Effect.repeat({
          until: (all) => all.filter(({ method }) => method === "personal_sign").length === 2,
        }),
      );
      yield* app.cancel;
      yield* coinbase.wallet.unlock;
      assert.strictEqual(yield* Fiber.join(connecting), 4001);
      assert.strictEqual(yield* Fiber.join(paying), HASH);
    }),
  );

  it.live("a `Connection.connect` that is interrupted closes the popup, or hides the button", () =>
    Effect.gen(function* () {
      const kept = store();
      const coinbase = watched(yield* wallet({ silent: ["eth_requestAccounts"] }));
      const app = yield* page(coinbase, kept.layer);
      const services = yield* Layer.build(
        Connection.layer().pipe(
          Layer.provideMerge(CoinbaseWallet.wallets),
          Layer.provide(Layer.succeedContext(app.context)),
        ),
      );
      const [listed] = yield* Effect.provideContext(Wallets.get, services);
      const connect = Effect.forkChild(
        Effect.provideContext(Connection.connect(listed!), services),
      );
      const popup = yield* connect;
      yield* asked(coinbase, "eth_requestAccounts");
      yield* Fiber.interrupt(popup);
      yield* until(() => coinbase.windows[0]!.closed);

      const shown: Array<string | undefined> = [];
      yield* Effect.forkChild(
        Stream.runForEach(app.blocked, (blocked) =>
          Effect.sync(() => shown.push(Option.getOrUndefined(blocked)?.method)),
        ),
      );
      yield* until(() => shown.length === 1);
      yield* coinbase.block(true);
      const button = yield* connect;
      yield* until(() => shown.length === 2);
      yield* Fiber.interrupt(button);
      yield* until(() => shown.length === 3);
      assert.deepStrictEqual(shown, [undefined, "eth_requestAccounts", undefined]);
      const state = yield* Effect.provideContext(Connection.get, services);
      assert.strictEqual(state._tag, "Disconnected");
    }),
  );

  it.live("an answer that is there when the app disconnects brings no key back", () =>
    Effect.gen(function* () {
      const kept = store();
      let leave = () => {};
      // the handshake is answered, and not read yet
      const coinbase = watched(yield* wallet(), () => leave());
      const app = yield* page(coinbase, kept.layer);
      leave = () => void Effect.runFork(app.disconnect);
      assert.strictEqual(yield* codeOf(app.ask("eth_requestAccounts")), 4001);
      yield* Effect.sleep(10);
      assert.strictEqual(kept.values.size, 0);
    }),
  );

  it.live("a request the page cannot write closes the popup, unless another one is in it", () =>
    Effect.gen(function* () {
      const coinbase = watched(yield* wallet({ silent: ["personal_sign"] }));
      const app = yield* page(coinbase);
      yield* app.ask("eth_requestAccounts");
      yield* coinbase.close;
      const unwritten = app.ask("wallet_watchAsset", [{ amount: 1n }]);
      assert.strictEqual(yield* codeOf(unwritten), -32603);
      assert.isTrue(coinbase.windows[1]!.closed);

      const signing = yield* Effect.forkChild(app.ask("personal_sign", hello));
      yield* asked(coinbase, "personal_sign");
      assert.strictEqual(yield* codeOf(unwritten), -32603);
      assert.isFalse(coinbase.windows[2]!.closed);
      yield* coinbase.wallet.unlock;
      assert.strictEqual(yield* Fiber.join(signing), SIGNATURE);
    }),
  );
});

describe("CoinbaseWallet.blocked", { concurrent: true }, () => {
  /** What a page shows for a blocked popup, and every value it was given. */
  const showing = Effect.fnUntraced(function* (app: Effect.Success<ReturnType<typeof page>>) {
    const seen: Array<CoinbaseWallet.Blocked | undefined> = [];
    const fiber = yield* Effect.forkChild(
      Stream.runForEach(app.blocked, (blocked) =>
        Effect.sync(() => void seen.push(Option.getOrUndefined(blocked))),
      ),
    );
    yield* until(() => seen.length > 0);
    return { seen, fiber };
  });

  it.effect("nobody shows it within a second: the request fails", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      yield* coinbase.block(true);
      const signing = yield* Effect.forkChild(Effect.flip(app.ask("personal_sign", hello)));
      yield* TestClock.adjust("999 millis");
      assert.isUndefined(signing.pollUnsafe());
      yield* TestClock.adjust("1 millis");
      const refused = yield* Fiber.join(signing);
      assert.strictEqual(refused.code, -32603);
      assert.include(refused.message, "The browser blocked the popup");
      // a signer reads there that a payment was not sent, and a page why
      assert.deepStrictEqual(refused.data, { sent: false, reason: { _tag: "PopupBlocked" } });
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

  it.live("a payment that waits for it keeps the chain it was asked on", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      const { seen } = yield* showing(app);
      yield* coinbase.block(true);
      const onBase = { ...payment, chainId: "0x2105" };
      const paying = yield* Effect.forkChild(app.ask("eth_sendTransaction", [onBase]));
      yield* until(() => seen.length === 2);
      yield* app.ask("wallet_switchEthereumChain", [{ chainId: "0x1" }]);
      yield* coinbase.block(false);
      yield* seen[1]!.open;
      yield* Fiber.join(paying);
      // the wallet is on the chain that the message names
      const on = Effect.promise(() => coinbase.wallet.provider.request({ method: "eth_chainId" }));
      assert.strictEqual(yield* on, "0x2105");
    }),
  );

  it.effect("shown once the request waits, or by another part of the page: in time", () =>
    Effect.gen(function* () {
      const { app, coinbase } = yield* connected();
      yield* coinbase.block(true);
      const signing = yield* Effect.forkChild(app.ask("personal_sign", hello));
      // a dialog that is drawn because a wallet is asked
      yield* TestClock.adjust(100);
      const first = yield* showing(app);
      assert.strictEqual(first.seen[0]?.method, "personal_sign");
      yield* TestClock.adjust(1_100); // past the second: somebody listens
      yield* Fiber.interrupt(first.fiber);
      yield* TestClock.adjust(700);
      const second = yield* showing(app);
      yield* Fiber.interrupt(second.fiber);
      // each time nobody does, there is a second: this is past the end of the first one
      yield* TestClock.adjust(700);
      const third = yield* showing(app);
      yield* coinbase.block(false);
      yield* third.seen[0]!.open;
      assert.strictEqual(yield* Fiber.join(signing), SIGNATURE);
    }),
  );

  it.live("connecting again in a click opens the popup the first one waits for", () =>
    Effect.gen(function* () {
      const coinbase = yield* wallet();
      const app = yield* page(coinbase);
      const { seen } = yield* showing(app);
      yield* coinbase.block(true);
      const first = yield* Effect.forkChild(app.ask("eth_requestAccounts"));
      yield* until(() => seen.length === 2);
      yield* coinbase.block(false);
      assert.deepStrictEqual(yield* app.ask("eth_requestAccounts"), [wire.alice]);
      assert.deepStrictEqual(yield* Fiber.join(first), [wire.alice]);
      assert.strictEqual(yield* coinbase.opened, 1);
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

  it.effect("a payment whose popup closed itself waits too, and cancel says it was not sent", () =>
    Effect.gen(function* () {
      const { app, coinbase, leaves } = yield* leaving();
      const { seen } = yield* showing(app);
      yield* coinbase.block(true);
      leaves();
      const paying = yield* Effect.forkChild(
        Effect.flip(app.ask("eth_sendTransaction", [payment])),
      );
      yield* until(() => seen.length === 2);
      yield* seen[1]!.cancel;
      const { code, data } = yield* Fiber.join(paying);
      assert.deepStrictEqual([code, data], [4001, { sent: false }]);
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
      const coinbase = yield* wallet({}, 1);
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
      const coinbase = watched(yield* wallet());
      const [one, other] = [yield* page(coinbase, kept.layer), yield* page(coinbase, kept.layer)];
      yield* one.ask("eth_requestAccounts");
      yield* coinbase.close;
      yield* other.disconnect;
      assert.strictEqual(yield* codeOf(one.ask("personal_sign", hello)), 4100);
      assert.deepStrictEqual(coinbase.windows, [{ closed: true }, { closed: true }]);
      const { length } = yield* coinbase.wallet.requests;
      yield* one.ask("eth_requestAccounts");
      assert.isAbove((yield* coinbase.wallet.requests).length, length);
    }),
  );

  it.live("an answer does not undo what another tab disconnected", () =>
    Effect.gen(function* () {
      const kept = store();
      const coinbase = yield* wallet({ silent: ["personal_sign"] });
      const [one, other] = [yield* page(coinbase, kept.layer), yield* page(coinbase, kept.layer)];
      yield* one.ask("eth_requestAccounts");
      const signing = yield* Effect.forkChild(one.ask("personal_sign", hello));
      yield* asked(coinbase, "personal_sign");
      yield* other.disconnect;
      yield* coinbase.wallet.unlock;
      // the person signed: it is an answer, and it brings nothing back
      assert.strictEqual(yield* Fiber.join(signing), SIGNATURE);
      assert.strictEqual(kept.values.size, 0);
      assert.deepStrictEqual(yield* other.ask("eth_accounts"), []);
      assert.deepStrictEqual(one.events.at(-1), ["accountsChanged", []]);
    }),
  );

  it.live("an answer does not overwrite what another tab connected since", () =>
    Effect.gen(function* () {
      const kept = store();
      const coinbase = yield* wallet({ silent: ["personal_sign"] });
      const [one, other] = [yield* page(coinbase, kept.layer), yield* page(coinbase, kept.layer)];
      yield* one.ask("eth_requestAccounts");
      const signing = yield* Effect.forkChild(one.ask("personal_sign", hello));
      yield* asked(coinbase, "personal_sign");
      yield* other.disconnect;
      yield* other.ask("eth_requestAccounts");
      const connected = [...kept.values];
      yield* coinbase.wallet.unlock;
      assert.strictEqual(yield* Fiber.join(signing), SIGNATURE);
      assert.deepStrictEqual([...kept.values], connected);
      assert.strictEqual(yield* one.ask("personal_sign", hello), SIGNATURE);
    }),
  );

  it.live("a connection another tab disconnected meanwhile is none: 4100", () =>
    Effect.gen(function* () {
      const kept = store();
      const coinbase = yield* wallet({ silent: ["eth_requestAccounts"] });
      const [one, other] = [yield* page(coinbase, kept.layer), yield* page(coinbase, kept.layer)];
      const connecting = yield* Effect.forkChild(codeOf(one.ask("eth_requestAccounts")));
      yield* asked(coinbase, "eth_requestAccounts");
      yield* other.disconnect;
      yield* coinbase.wallet.unlock;
      assert.strictEqual(yield* Fiber.join(connecting), 4100);
      assert.strictEqual(kept.values.size, 0);
    }),
  );

  it.live("keys that do not fit are forgotten: the popup closes, and connecting works again", () =>
    Effect.gen(function* () {
      const kept = store();
      const coinbase = watched(yield* wallet());
      yield* Effect.scoped(
        Effect.flatMap(page(coinbase, kept.layer), (app) => app.ask("eth_requestAccounts")),
      );
      const [[key, session]] = [...kept.values] as [[string, string]];
      kept.values.set(key, JSON.stringify({ ...JSON.parse(session), wallet: "30" }));
      const app = yield* page(coinbase, kept.layer);
      assert.strictEqual(yield* codeOf(app.ask("personal_sign", hello)), -32603);
      assert.isTrue(coinbase.windows.every(({ closed }) => closed));
      assert.deepStrictEqual(yield* app.ask("eth_accounts"), []);
      assert.strictEqual(kept.values.size, 0);
      assert.deepStrictEqual(yield* app.ask("eth_requestAccounts"), [wire.alice]);
      assert.strictEqual(yield* app.ask("personal_sign", hello), SIGNATURE);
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

  it.live("says its version, and one of another version is as nothing", () =>
    Effect.gen(function* () {
      const kept = store();
      const coinbase = yield* wallet();
      yield* (yield* page(coinbase, kept.layer)).ask("eth_requestAccounts");
      const [[key, text]] = [...kept.values] as [[string, string]];
      const { v, ...session } = JSON.parse(text);
      assert.strictEqual(v, 1);
      const accountsOf = (record: object) =>
        Effect.gen(function* () {
          kept.values.set(key, JSON.stringify(record));
          const app = yield* page(coinbase, kept.layer);
          return yield* app.ask("eth_accounts");
        });
      // a page of before there was a version wrote the first one
      assert.deepStrictEqual(yield* accountsOf(session), [wire.alice]);
      assert.deepStrictEqual(yield* accountsOf({ ...session, v: 2 }), []);
      const app = yield* page(coinbase, kept.layer);
      assert.deepStrictEqual(yield* app.ask("eth_requestAccounts"), [wire.alice]);
      assert.strictEqual(JSON.parse(kept.values.get(key)!).v, 1);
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
