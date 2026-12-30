import { assert, describe, it } from "@effect/vitest";
import {
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  References,
  Result,
  Scheduler,
  Scope,
} from "effect";
import { TestClock } from "effect/testing";
import {
  type Address,
  Chain,
  Connection,
  type Eip1193,
  Signer,
  SignOnly,
  Wallets,
} from "../../src/index.ts";
import { TestWallet } from "../../src/testing.ts";
import {
  alice,
  asked,
  bob,
  gives,
  HASH,
  node,
  on,
  paramsOf,
  refuses,
  submission,
  tagged,
  wallet as scripted,
} from "../signer/wallet/scripted.ts";
import { announcing, app, EVENTS, interrupted, listed, turn, until, user, watched } from "./app.ts";
import { extension, page } from "./page.ts";

const carol = `0x${"c4".repeat(20)}` as Address.Address;

const disconnected: Connection.State = { _tag: "Disconnected" };

/** After `Connection.disconnect`: the wallet the user left is remembered as such. */
const leftTestWallet: Connection.State = { _tag: "Disconnected", left: "test.wallet" };

const connectedTo = (
  wallet: string,
  accounts: readonly [Address.Address, ...Array<Address.Address>],
  chainId = 1,
): Connection.Connected => ({ _tag: "Connected", wallet, accounts, chainId });

/** What storage held: a connection to the test wallet, with alice, on mainnet. */
const stored: Connection.Reconnecting = {
  _tag: "Reconnecting",
  wallet: "test.wallet",
  accounts: [alice],
  chainId: 1,
};

/** A wallet of a test, on mainnet, that also knows Optimism. It needs no node. */
const testWallet = (options: Partial<TestWallet.Options> = {}) =>
  TestWallet.make({ accounts: [alice], chains: [1, 10], ...options });

/** What the wallet was asked, method by method. */
const requests = (wallet: TestWallet.TestWallet) =>
  Effect.map(wallet.requests, (list) => list.map((request) => request.method));

/** How many listeners each event of a connection has on the wallet. */
const listening = (wallet: TestWallet.TestWallet) => Effect.forEach(EVENTS, wallet.listenerCount);

/** A wallet that opens its prompt, and whose user never answers. */
const silent = () => listed("silent.wallet", scripted({ eth_requestAccounts: () => Effect.never }));

describe("Connection.connect", () => {
  it.effect("asks the wallet for its accounts and its chain, and is connected", () =>
    Effect.gen(function* () {
      const asking = user();
      const wallet = yield* testWallet({
        accounts: [alice, bob],
        approve: asking.approve,
      });
      const states = yield* watched;
      const state = yield* Connection.connect(wallet.wallet);
      yield* turn;
      assert.deepStrictEqual(state, connectedTo("test.wallet", [alice, bob]));
      assert.deepStrictEqual(yield* Connection.get, state);
      assert.deepStrictEqual(states, [
        disconnected,
        { _tag: "Connecting", wallet: "test.wallet" },
        state,
      ]);
      assert.deepStrictEqual(yield* requests(wallet), ["eth_requestAccounts", "eth_chainId"]);
      // one prompt, and from then on the wallet is listened to
      assert.deepStrictEqual(asking.prompts, ["eth_requestAccounts"]);
      assert.deepStrictEqual(yield* listening(wallet), [1, 1, 1]);
      assert.strictEqual(yield* wallet.listenerCount("message"), 0);
    }).pipe(app(), node()),
  );

  it.effect("shows the wallet as connecting while its prompt is open", () =>
    Effect.gen(function* () {
      const connecting = yield* Effect.forkChild(Connection.connect(silent()));
      yield* turn;
      assert.deepStrictEqual(yield* Connection.get, {
        _tag: "Connecting",
        wallet: "silent.wallet",
      });
      yield* Fiber.interrupt(connecting);
    }).pipe(app()),
  );

  it.effect(
    "gives up a wallet that was approved and does not say its chain, after 10 seconds",
    () =>
      Effect.gen(function* () {
        const state = { answers: false };
        const provider = scripted({
          eth_requestAccounts: gives([alice]),
          eth_chainId: () => (state.answers ? Effect.succeed("0x1") : Effect.never),
        });
        const mute = listed("mute.wallet", provider);
        const connecting = yield* Effect.forkChild(Effect.flip(Connection.connect(mute)));
        yield* turn;
        yield* TestClock.adjust("9999 millis");
        assert.strictEqual((yield* Connection.get)._tag, "Connecting");
        yield* TestClock.adjust("1 millis");
        const error = yield* Fiber.join(connecting);
        assert.strictEqual(tagged(error), "SignerError Unknown");
        assert.strictEqual(error.message, "The wallet did not say in time which chain it is on");
        assert.deepStrictEqual(yield* Connection.get, disconnected);
        state.answers = true;
        assert.deepStrictEqual(
          yield* Connection.connect(mute),
          connectedTo("mute.wallet", [alice]),
        );
      }).pipe(app()),
  );

  it.effect("is SignerRejected when the user refuses, and the state is as before", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet({
        approve: user("eth_requestAccounts").approve,
      });
      const states = yield* watched;
      const error = yield* Effect.flip(Connection.connect(wallet.wallet));
      yield* turn;
      assert.strictEqual(error._tag, "SignerRejected");
      assert.strictEqual(error.message, "The user refused to connect");
      assert.deepStrictEqual(states, [
        disconnected,
        { _tag: "Connecting", wallet: "test.wallet" },
        disconnected,
      ]);
      assert.deepStrictEqual(yield* requests(wallet), ["eth_requestAccounts"]);
      assert.deepStrictEqual(yield* listening(wallet), [0, 0, 0]);
    }).pipe(app(), node()),
  );

  it.effect("leaves the connected wallet as it is when another one refuses", () =>
    Effect.gen(function* () {
      const first = yield* testWallet();
      const second = yield* testWallet({
        accounts: [bob],
        approve: user("eth_requestAccounts").approve,
      });
      const before = yield* Connection.connect(first.wallet);
      const error = yield* Effect.flip(
        Connection.connect({ ...second.wallet, id: "other.wallet" }),
      );
      assert.strictEqual(error._tag, "SignerRejected");
      assert.deepStrictEqual(yield* Connection.get, before);
      assert.deepStrictEqual(yield* listening(first), [1, 1, 1]);
      assert.deepStrictEqual(yield* listening(second), [0, 0, 0]);
      // and the first is still heard
      yield* first.setChain(10);
      assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [alice], 10));
    }).pipe(app(), node()),
  );

  it.effect("fails with Unauthorized when the wallet gives no account", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet({ accounts: [] });
      const error = yield* Effect.flip(Connection.connect(wallet.wallet));
      assert.strictEqual(tagged(error), "SignerError Unauthorized");
      assert.strictEqual(error.message, "The wallet gave no account");
      assert.deepStrictEqual(yield* Connection.get, disconnected);
      assert.deepStrictEqual(yield* listening(wallet), [0, 0, 0]);
    }).pipe(app(), node()),
  );

  it.effect("fails as a value, whatever the wallet does", () =>
    Effect.gen(function* () {
      const failing = (provider: Wallets.Wallet["provider"] | ReturnType<typeof scripted>) =>
        Effect.flip(
          Connection.connect(
            "request" in provider
              ? listed("odd.wallet", provider)
              : { id: "odd.wallet", name: "Odd", provider },
          ),
        );
      // a wallet whose SDK does not load
      const unloaded = new Signer.Error({
        reason: { _tag: "Unknown" },
        message: "The SDK did not load",
      });
      assert.strictEqual(yield* failing(Effect.fail(unloaded)), unloaded);
      // what a wallet answers, by its code
      const codes = [
        [4100, "SignerError Unauthorized", "The wallet could not connect"],
        [4900, "SignerError Disconnected", "The wallet could not connect"],
        [-32002, "SignerError RequestPending", "The wallet could not connect"],
        [4200, "SignerError Unsupported", "The wallet, or the network it uses, cannot connect"],
        [-32000, "SignerError Unknown", "The wallet could not connect"],
      ] as const;
      for (const [code, expected, message] of codes) {
        const error = yield* failing(scripted({ eth_requestAccounts: refuses(code) }));
        assert.strictEqual(tagged(error), expected);
        assert.include(error.message, message);
      }
      // accounts, and then no chain
      const chainless = yield* failing(scripted({ eth_requestAccounts: gives([alice]) }));
      assert.strictEqual(tagged(chainless), "SignerError Unsupported");
      assert.include(chainless.message, "cannot say which chain it is on");
      // what is no JSON-RPC at all: a provider that throws, one that answers nonsense
      const throwing = yield* failing({
        request: () => {
          throw new Error("this provider is broken");
        },
        on: () => {
          throw new Error("this provider has no events");
        },
        removeListener: () => {},
        requests: [],
        emit: () => {},
        listenerCount: () => 0,
      });
      assert.strictEqual(tagged(throwing), "SignerError Unknown");
      // an account is shown to a person, and goes in a link to an explorer: it is hex to its last digit
      for (const accounts of ["alice", [`0x/../${"a".repeat(36)}`]]) {
        const nonsense = yield* failing(
          scripted({ eth_requestAccounts: gives(accounts), eth_chainId: gives("0x1") }),
        );
        assert.strictEqual(tagged(nonsense), "SignerError Unknown");
      }
      assert.deepStrictEqual(yield* Connection.get, disconnected);
    }).pipe(app()),
  );

  it.effect("connects a wallet whose events cannot be listened to", () =>
    Effect.gen(function* () {
      const provider = scripted({ eth_requestAccounts: gives([alice]), eth_chainId: gives("0x1") });
      const deaf = {
        ...provider,
        on: () => {
          throw new Error("this provider has no events");
        },
      };
      const state = yield* Connection.connect(listed("deaf.wallet", deaf));
      assert.deepStrictEqual(state, connectedTo("deaf.wallet", [alice]));
    }).pipe(app()),
  );

  it.effect("interrupts the first of two connects in a row", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      const states = yield* watched;
      const first = yield* Effect.forkChild(Connection.connect(silent()));
      yield* turn;
      const state = yield* Connection.connect(wallet.wallet);
      yield* turn;
      assert.isTrue(interrupted(first));
      assert.deepStrictEqual(yield* Connection.get, state);
      assert.deepStrictEqual(states, [
        disconnected,
        { _tag: "Connecting", wallet: "silent.wallet" },
        { _tag: "Connecting", wallet: "test.wallet" },
        state,
      ]);
    }).pipe(app(), node()),
  );

  it.effect("gives the state it had when whoever asked gives up", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      const before = yield* Connection.connect(wallet.wallet);
      const connecting = yield* Effect.forkChild(Connection.connect(silent()));
      yield* turn;
      assert.strictEqual((yield* Connection.get)._tag, "Connecting");
      yield* Fiber.interrupt(connecting);
      assert.deepStrictEqual(yield* Connection.get, before);
      assert.deepStrictEqual(yield* listening(wallet), [1, 1, 1]);
    }).pipe(app(), node()),
  );

  // Effect gives another fiber a turn after 2,048 steps of one: that is where it is given up.
  it.effect("asks the wallet no more, at whichever step whoever asked gives up", () =>
    Effect.gen(function* () {
      const pause = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
      for (let steps = 1; steps <= 60; steps++) {
        const connecting = yield* Effect.forkChild(
          Effect.provideService(Connection.connect(silent()), Scheduler.MaxOpsBeforeYield, steps),
          { startImmediately: true },
        );
        yield* Fiber.interrupt(connecting);
        yield* pause;
        const state = yield* Connection.get;
        assert.deepStrictEqual(state, disconnected, `given up with turns of ${steps} steps`);
      }
    }).pipe(app()),
  );

  it.effect("stops listening to the wallet before when another one is connected", () =>
    Effect.gen(function* () {
      const first = yield* testWallet();
      const second = yield* testWallet({ accounts: [bob], chains: [10] });
      yield* Connection.connect(first.wallet);
      const state = yield* Connection.connect({ ...second.wallet, id: "other.wallet" });
      assert.deepStrictEqual(state, connectedTo("other.wallet", [bob], 10));
      assert.deepStrictEqual(yield* listening(first), [0, 0, 0]);
      assert.deepStrictEqual(yield* listening(second), [1, 1, 1]);
      // what the first one says is no longer the app's business
      yield* first.setAccounts([carol]);
      yield* first.disconnect;
      assert.deepStrictEqual(yield* Connection.get, state);
    }).pipe(app(), node()),
  );

  it.effect("connects the same wallet again, and listens to it once", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      yield* Connection.connect(wallet.wallet);
      yield* wallet.setAccounts([bob, alice]);
      const state = yield* Connection.connect(wallet.wallet);
      assert.deepStrictEqual(state, connectedTo("test.wallet", [bob, alice]));
      assert.deepStrictEqual(yield* listening(wallet), [1, 1, 1]);
    }).pipe(app(), node()),
  );
});

describe("Connection: a user who changes account before the wallet said its chain", () => {
  const attempts = { connect: Connection.connect, reconnect: () => Connection.reconnect };

  it.effect.each(["connect", "reconnect"] as const)("is followed, by %s", (name) =>
    Effect.gen(function* () {
      const wallet = yield* testWallet({
        accounts: [alice, bob],
        permitted: name === "reconnect",
        silent: ["eth_chainId"],
      });
      yield* Effect.gen(function* () {
        const states = yield* watched;
        const connecting = yield* Effect.forkChild(attempts[name](wallet.wallet));
        yield* turn;
        yield* wallet.setAccounts([carol]);
        yield* wallet.setAccounts([bob, alice]);
        yield* wallet.unlock;
        const state = connectedTo("test.wallet", [bob, alice]);
        assert.deepStrictEqual(yield* Fiber.join(connecting), state);
        assert.deepStrictEqual(yield* Connection.get, state);
        yield* turn;
        // the page is never told of the accounts before
        assert.deepStrictEqual(states.slice(1), name === "connect" ? [states[1], state] : [state]);
        assert.deepStrictEqual(yield* listening(wallet), [1, 1, 1]);
        const accounts = name === "connect" ? "eth_requestAccounts" : "eth_accounts";
        assert.deepStrictEqual(yield* requests(wallet), [accounts, "eth_chainId"]);
      }).pipe(
        app(name === "reconnect" ? { initial: stored } : undefined, Wallets.of([wallet.wallet])),
      );
    }).pipe(node()),
  );

  it.effect("has no connection when they take every account away", () =>
    Effect.gen(function* () {
      for (const name of ["connect", "reconnect"] as const) {
        const wallet = yield* testWallet({ permitted: true, silent: ["eth_chainId"] });
        yield* Effect.gen(function* () {
          const connecting = yield* Effect.forkChild(Effect.result(attempts[name](wallet.wallet)));
          yield* turn;
          yield* wallet.setAccounts([]);
          yield* wallet.unlock;
          const ended = yield* Fiber.join(connecting);
          if (name === "connect") {
            assert.isTrue(Result.isFailure(ended));
            assert.deepInclude(Result.isFailure(ended) && ended.failure, {
              reason: { _tag: "Unauthorized" },
              message: "The wallet gave no account",
            });
          } else {
            assert.deepStrictEqual(ended, Result.succeed(disconnected));
          }
          assert.deepStrictEqual(yield* Connection.get, disconnected);
          assert.deepStrictEqual(yield* listening(wallet), [0, 0, 0]);
        }).pipe(
          app(name === "reconnect" ? { initial: stored } : undefined, Wallets.of([wallet.wallet])),
        );
      }
    }).pipe(node()),
  );

  it.effect("is followed up to the moment the connection listens itself", () =>
    Effect.gen(function* () {
      for (const accounts of [[bob], []]) {
        const provider = scripted({
          eth_requestAccounts: gives([alice]),
          eth_chainId: gives("0x1"),
        });
        let listeners = 0;
        const late: Eip1193.Provider = {
          request: (args) => provider.request(args),
          on: (event, listener) => {
            // the last event before the listener of the connection is there
            if (event === "accountsChanged" && ++listeners === 2) provider.emit(event, accounts);
            provider.on(event, listener);
          },
          removeListener: (event, listener) => provider.removeListener(event, listener),
        };
        yield* Connection.connect(listed("late.wallet", late));
        const state = yield* Connection.get;
        assert.deepStrictEqual(
          state,
          accounts.length === 0 ? disconnected : connectedTo("late.wallet", [bob]),
        );
        assert.strictEqual(provider.listenerCount("accountsChanged"), accounts.length);
      }
    }).pipe(app()),
  );

  it.effect("is listened to no more once the attempt is given up", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet({ silent: ["eth_chainId"] });
      const connecting = yield* Effect.forkChild(Connection.connect(wallet.wallet));
      yield* turn;
      assert.deepStrictEqual(yield* listening(wallet), [1, 0, 0]);
      yield* Fiber.interrupt(connecting);
      assert.deepStrictEqual(yield* listening(wallet), [0, 0, 0]);
    }).pipe(app(), node()),
  );
});

describe("Connection: what the connected wallet says", () => {
  it.effect("follows the user who changes account: the first is the active one", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet({ accounts: [alice, bob] });
      yield* Connection.connect(wallet.wallet);
      const states = yield* watched;
      yield* wallet.setAccounts([bob, alice]);
      // the state has changed when the wallet has said it
      assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [bob, alice]));
      yield* wallet.setAccounts([carol]);
      yield* turn;
      assert.deepStrictEqual(states, [
        connectedTo("test.wallet", [alice, bob]),
        connectedTo("test.wallet", [bob, alice]),
        connectedTo("test.wallet", [carol]),
      ]);
    }).pipe(app(), node()),
  );

  it.effect("follows the user who changes chain", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      yield* Connection.connect(wallet.wallet);
      yield* wallet.setChain(10);
      assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [alice], 10));
      // a chain the app has no node for is the wallet's chain all the same
      yield* wallet.setChain(8453);
      assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [alice], 8453));
    }).pipe(app(), node()),
  );

  it.effect("is disconnected when the user removes every account, and listens no more", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      yield* Connection.connect(wallet.wallet);
      yield* wallet.setAccounts([]);
      assert.deepStrictEqual(yield* Connection.get, disconnected);
      assert.deepStrictEqual(yield* listening(wallet), [0, 0, 0]);
      // the accounts come back: only a connect makes a connection
      yield* wallet.setAccounts([alice]);
      assert.deepStrictEqual(yield* Connection.get, disconnected);
    }).pipe(app(), node()),
  );

  it.effect("is disconnected when the wallet disconnects, and listens for its accounts alone", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      yield* Connection.connect(wallet.wallet);
      yield* wallet.disconnect;
      // not at once: the wallet is asked first, and it answers nothing any more
      yield* until("Disconnected");
      yield* turn;
      assert.deepStrictEqual(yield* listening(wallet), [1, 0, 0]);
      assert.deepStrictEqual((yield* requests(wallet)).slice(2), ["eth_accounts"]);
    }).pipe(app(), node()),
  );

  it.effect("hears nothing in a payload that does not read", () =>
    Effect.gen(function* () {
      const provider = scripted({ eth_requestAccounts: gives([alice]), eth_chainId: gives("0x1") });
      const state = yield* Connection.connect(listed("odd.wallet", provider));
      const states = yield* watched;
      for (const payload of [undefined, null, "0x", [alice, "bob"], { accounts: [alice] }, 1]) {
        provider.emit("accountsChanged", payload);
      }
      for (const payload of [undefined, null, "mainnet", 10, { chainId: "0xa" }, [], "-0x1"]) {
        provider.emit("chainChanged", payload);
      }
      yield* turn;
      assert.deepStrictEqual(states, [state]);
      // an address in any case is the lowercase one, a chain is read from hex
      provider.emit("accountsChanged", [alice.toUpperCase().replace("0X", "0x")]);
      provider.emit("chainChanged", "0xA");
      assert.deepStrictEqual(yield* Connection.get, connectedTo("odd.wallet", [alice], 10));
    }).pipe(app()),
  );

  it.effect("hears a wallet that goes deaf once it has lost its last listener, as Rainbow", () =>
    Effect.gen(function* () {
      const wallet = scripted({
        eth_requestAccounts: gives([alice]),
        eth_chainId: gives("0x1"),
        wallet_switchEthereumChain: gives(null),
      });
      let held = 0;
      let deaf = false;
      const provider: Eip1193.Provider = {
        request: (asked) => wallet.request(asked),
        on: (event, listener) => {
          held++;
          if (!deaf) wallet.on(event, listener);
        },
        removeListener: (event, listener) => {
          deaf ||= --held === 0;
          wallet.removeListener(event, listener);
        },
      };
      yield* Connection.connect(listed("deaf.wallet", provider));
      yield* Connection.switchChain(1);
      wallet.emit("accountsChanged", [carol]);
      assert.deepStrictEqual(yield* Connection.get, connectedTo("deaf.wallet", [carol], 1));
    }).pipe(app()),
  );

  it.effect("keeps what it says while another wallet is asked", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      yield* Connection.connect(wallet.wallet);
      const connecting = yield* Effect.forkChild(Connection.connect(silent()));
      yield* turn;
      const states = yield* watched;
      yield* wallet.setAccounts([carol]);
      yield* wallet.setChain(10);
      yield* turn;
      // the other one is being asked still, and the page shows this one as it is
      const during = (account: Address.Address, chainId: number) => ({
        _tag: "Connecting",
        wallet: "silent.wallet",
        replaces: connectedTo("test.wallet", [account], chainId),
      });
      assert.deepStrictEqual<ReadonlyArray<unknown>>(states, [
        during(alice, 1),
        during(carol, 1),
        during(carol, 10),
      ]);
      assert.strictEqual(yield* Connection.get, yield* Connection.get);
      yield* Fiber.interrupt(connecting);
      assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [carol], 10));
    }).pipe(app(), node()),
  );

  it.effect("is disconnected after a refusal when the wallet before left meanwhile", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      yield* Connection.connect(wallet.wallet);
      const connecting = yield* Effect.forkChild(Connection.connect(silent()));
      yield* turn;
      yield* wallet.disconnect;
      yield* turn;
      assert.strictEqual((yield* Connection.get)._tag, "Connecting");
      yield* Fiber.interrupt(connecting);
      assert.deepStrictEqual(yield* Connection.get, disconnected);
    }).pipe(app(), node()),
  );
});

describe("Connection: a wallet that says it lost its chains", () => {
  /** A wallet that connects alice on mainnet, and answers `eth_accounts` as the test says. */
  const holding = (accounts: Parameters<typeof scripted>[0][string]) =>
    scripted({
      eth_requestAccounts: gives([alice]),
      eth_chainId: gives("0x1"),
      eth_accounts: accounts,
    });

  it.effect("is asked for its accounts, and stays connected when it has them", () =>
    Effect.gen(function* () {
      const provider = holding(gives([bob, alice]));
      yield* Connection.connect(listed("flaky.wallet", provider));
      // what MetaMask says while it finds its node again
      provider.emit("disconnect", { code: 1013, message: "Disconnected from chain" });
      yield* turn;
      // connected, with the accounts it has now
      assert.deepStrictEqual(yield* Connection.get, connectedTo("flaky.wallet", [bob, alice]));
      assert.deepStrictEqual(asked(provider).slice(2), ["eth_accounts"]);
      assert.deepStrictEqual(
        EVENTS.map((event) => provider.listenerCount(event)),
        [1, 1, 1],
      );
      // whatever it says with it: no code is read
      for (const reason of [
        { code: 4900, message: "Disconnected" },
        { code: 1011 },
        undefined,
        1,
      ]) {
        provider.emit("disconnect", reason);
      }
      yield* turn;
      assert.deepStrictEqual(yield* Connection.get, connectedTo("flaky.wallet", [bob, alice]));
      assert.strictEqual(paramsOf(provider, "eth_accounts").length, 5);
    }).pipe(app()),
  );

  it.effect("is disconnected when it has no account left, or cannot say", () =>
    Effect.gen(function* () {
      const answers = [
        gives([]),
        refuses(4900),
        gives("alice"),
        () => Effect.fail(new Error("this provider is broken")),
      ];
      for (const accounts of answers) {
        const provider = holding(accounts);
        const state = Effect.gen(function* () {
          yield* Connection.connect(listed("gone.wallet", provider));
          provider.emit("disconnect", { code: 4900, message: "Disconnected" });
          yield* turn;
          return yield* Connection.get;
        }).pipe(app());
        assert.deepStrictEqual(yield* state, disconnected);
        assert.deepStrictEqual(
          EVENTS.map((event) => provider.listenerCount(event)),
          [0, 0, 0],
        );
      }
    }),
  );

  it.effect("changes nothing once another wallet is the connected one", () =>
    Effect.gen(function* () {
      // it answers when the test says so
      const answer = yield* Deferred.make<ReadonlyArray<Address.Address>>();
      const provider = holding(() => Deferred.await(answer));
      const other = yield* testWallet({ accounts: [bob] });
      yield* Connection.connect(listed("slow.wallet", provider));
      provider.emit("disconnect", { code: 1013, message: "Disconnected from chain" });
      yield* turn;
      const state = yield* Connection.connect(other.wallet);
      // the first wallet has no account left, and that is no longer the app's business
      yield* Deferred.succeed(answer, []);
      yield* turn;
      assert.deepStrictEqual(yield* Connection.get, state);
      assert.deepStrictEqual(yield* listening(other), [1, 1, 1]);
    }).pipe(app(), node()),
  );
});

describe("Connection.reconnect", () => {
  it.effect("does nothing when a wallet is connected or being asked, or none is remembered", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Connection.reconnect, disconnected);
        const state = yield* Connection.connect(wallet.wallet);
        assert.deepStrictEqual(yield* Connection.reconnect, state);
        assert.deepStrictEqual(yield* requests(wallet), ["eth_requestAccounts", "eth_chainId"]);
        const connecting = yield* Effect.forkChild(Connection.connect(silent()));
        yield* turn;
        assert.strictEqual((yield* Connection.reconnect)._tag, "Connecting");
        yield* Fiber.interrupt(connecting);
      }).pipe(app(undefined, Wallets.of([wallet.wallet])));
    }).pipe(node()),
  );

  it.effect("asks the wallet that is there, without a prompt, and has what it says now", () =>
    Effect.gen(function* () {
      const asking = user();
      // not what storage held: the user changed account and chain since
      const wallet = yield* testWallet({
        accounts: [bob, alice],
        permitted: true,
        chains: [10, 1],
        approve: asking.approve,
      });
      yield* Effect.gen(function* () {
        const states = yield* watched;
        const state = yield* Connection.reconnect;
        yield* turn;
        assert.deepStrictEqual(state, connectedTo("test.wallet", [bob, alice], 10));
        assert.deepStrictEqual(states, [stored, state]);
        assert.deepStrictEqual(yield* requests(wallet), ["eth_accounts", "eth_chainId"]);
        assert.deepStrictEqual(asking.prompts, []);
        assert.deepStrictEqual(yield* listening(wallet), [1, 1, 1]);
        // connected, as after a connect: the wallet is followed
        yield* wallet.setChain(1);
        assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [bob, alice]));
      }).pipe(app({ initial: stored }, Wallets.of([wallet.wallet])));
    }).pipe(node()),
  );

  describe("called while a click is asked", () => {
    const no = { code: 4001, message: "No" };
    const other = connectedTo("other.wallet", [bob]);

    /** A wallet whose user answers when the test says so. */
    const picked = Effect.map(
      Deferred.make<ReadonlyArray<Address.Address>, typeof no>(),
      (answer) => ({
        answer,
        wallet: listed(
          "other.wallet",
          scripted({
            eth_requestAccounts: () => Deferred.await(answer),
            eth_chainId: gives("0x1"),
          }),
        ),
      }),
    );

    // how the click ends, and the state the reconnection then ends in
    it.effect.each<
      readonly [
        name: string,
        end: (
          answer: Deferred.Deferred<ReadonlyArray<Address.Address>, typeof no>,
        ) => Effect.Effect<unknown, never, Connection.Connection>,
        state: Connection.State,
        asked: ReadonlyArray<string>,
      ]
    >([
      [
        "is refused: the remembered wallet is confirmed",
        (answer) => Deferred.fail(answer, no),
        connectedTo("test.wallet", [alice]),
        ["eth_accounts", "eth_chainId"],
      ],
      [
        "is given up: the remembered wallet is confirmed",
        () => Connection.cancel,
        connectedTo("test.wallet", [alice]),
        ["eth_accounts", "eth_chainId"],
      ],
      ["is approved: it is connected", (answer) => Deferred.succeed(answer, [bob]), other, []],
      [
        "is left: nothing is connected",
        () => Connection.disconnect,
        { ...disconnected, left: "other.wallet" },
        [],
      ],
    ])("waits for its end, which %s", ([, end, ends, requested]) =>
      Effect.gen(function* () {
        const wallet = yield* testWallet({ permitted: true });
        yield* Effect.gen(function* () {
          const { answer, wallet: clicked } = yield* picked;
          const click = yield* Effect.forkChild(Effect.exit(Connection.connect(clicked)));
          yield* turn;
          const reconnecting = yield* Effect.forkChild(Connection.reconnect);
          yield* turn;
          assert.strictEqual((yield* Connection.get)._tag, "Connecting");
          assert.deepStrictEqual(yield* requests(wallet), []);
          // a signature is not held up by the prompt of the click
          const session = Connection.Connection.use((connection) => connection.session);
          assert.strictEqual(tagged(yield* Effect.flip(session)), "SignerError Disconnected");
          yield* end(answer);
          yield* Fiber.join(click);
          assert.deepStrictEqual(yield* Fiber.join(reconnecting), ends);
          assert.deepStrictEqual(yield* Connection.get, ends);
          assert.deepStrictEqual(yield* requests(wallet), requested);
        }).pipe(app({ initial: stored }, Wallets.of([wallet.wallet])));
      }).pipe(node()),
    );
  });

  it.effect("waits for a wallet that announces itself after 500 ms", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet({ permitted: true });
      const source = yield* announcing;
      yield* Effect.gen(function* () {
        const reconnecting = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("500 millis");
        assert.isUndefined(reconnecting.pollUnsafe());
        assert.deepStrictEqual(yield* Connection.get, stored);
        // another wallet is not the one
        yield* source.announce({ ...wallet.wallet, id: "other.wallet" });
        yield* turn;
        assert.isUndefined(reconnecting.pollUnsafe());
        yield* source.announce(wallet.wallet);
        assert.deepStrictEqual(
          yield* Fiber.join(reconnecting),
          connectedTo("test.wallet", [alice]),
        );
      }).pipe(app({ initial: stored }, source.layer));
    }).pipe(node()),
  );

  it.effect("gives up a wallet that never announces itself, after 2 seconds", () =>
    Effect.gen(function* () {
      const source = yield* announcing;
      yield* Effect.gen(function* () {
        const states = yield* watched;
        const reconnecting = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("1999 millis");
        assert.isUndefined(reconnecting.pollUnsafe());
        yield* TestClock.adjust("1 millis");
        assert.deepStrictEqual(yield* Fiber.join(reconnecting), disconnected);
        yield* turn;
        assert.deepStrictEqual(states, [stored, disconnected]);
      }).pipe(app({ initial: stored }, source.layer));
    }),
  );

  describe("to the wallet of window.ethereum", () => {
    const injected = { ...stored, wallet: "injected" };

    it.effect("finds it, asked as soon as the page is there", () =>
      Effect.gen(function* () {
        const window = yield* page;
        window.ethereum = scripted({ eth_accounts: gives([alice]), eth_chainId: gives("0x1") });
        yield* Effect.gen(function* () {
          assert.deepStrictEqual(yield* Connection.reconnect, connectedTo("injected", [alice]));
        }).pipe(app({ initial: injected }, Wallets.browser));
      }),
    );

    it.effect("gives it up after 2 seconds when another wallet has announced itself", () =>
      Effect.gen(function* () {
        const window = yield* page;
        window.ethereum = scripted({ eth_accounts: gives([alice]), eth_chainId: gives("0x1") });
        window.install(extension("io.rabby", "Rabby"));
        yield* Effect.gen(function* () {
          const reconnecting = yield* Effect.forkChild(Connection.reconnect);
          yield* TestClock.adjust("2 seconds");
          assert.deepStrictEqual(yield* Fiber.join(reconnecting), disconnected);
        }).pipe(app({ initial: injected }, Wallets.browser));
      }),
    );

    it.effect("finds it in a source of the app, beside the wallets that announce themselves", () =>
      Effect.gen(function* () {
        const window = yield* page;
        const provider = scripted({ eth_accounts: gives([alice]), eth_chainId: gives("0x1") });
        window.install(extension("io.rabby", "Rabby"));
        yield* Effect.gen(function* () {
          assert.deepStrictEqual(yield* Connection.reconnect, connectedTo("injected", [alice]));
        }).pipe(
          app(
            { initial: injected },
            Wallets.all([Wallets.browser, Wallets.of([listed("injected", provider)])]),
          ),
        );
      }),
    );
  });

  it.effect("waits as long as reconnectTimeout says", () =>
    Effect.gen(function* () {
      const source = yield* announcing;
      yield* Effect.gen(function* () {
        const reconnecting = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("99 millis");
        assert.isUndefined(reconnecting.pollUnsafe());
        yield* TestClock.adjust("1 millis");
        assert.deepStrictEqual(yield* Fiber.join(reconnecting), disconnected);
      }).pipe(app({ initial: stored, reconnectTimeout: "100 millis" }, source.layer));
    }).pipe(node()),
  );

  it.effect("gives up a wallet that is there and does not answer, after as long again", () =>
    Effect.gen(function* () {
      const silent = [
        // its accounts never come
        listed("test.wallet", scripted({ eth_accounts: () => Effect.never })),
        // nor its chain
        listed(
          "test.wallet",
          scripted({ eth_accounts: gives([alice]), eth_chainId: () => Effect.never }),
        ),
        // an SDK that never finishes loading
        { id: "test.wallet", name: "Loading", provider: Effect.never },
      ];
      for (const wallet of silent) {
        const source = yield* announcing;
        yield* Effect.gen(function* () {
          const reconnecting = yield* Effect.forkChild(Connection.reconnect);
          // it shows up at the last moment: the wait for its answer starts then
          yield* TestClock.adjust("1999 millis");
          yield* source.announce(wallet);
          yield* TestClock.adjust("1999 millis");
          assert.isUndefined(reconnecting.pollUnsafe());
          assert.deepStrictEqual(yield* Connection.get, stored);
          // twice the timeout at most: a reconnection always ends
          yield* TestClock.adjust("1 millis");
          assert.deepStrictEqual(yield* Fiber.join(reconnecting), disconnected);
        }).pipe(app({ initial: stored }, source.layer));
      }
    }),
  );

  it.effect("connects a wallet that answers within its own wait, however late it showed up", () =>
    Effect.gen(function* () {
      const answer = yield* Deferred.make<ReadonlyArray<Address.Address>>();
      const wallet = listed(
        "test.wallet",
        scripted({ eth_accounts: () => Deferred.await(answer), eth_chainId: gives("0xa") }),
      );
      const source = yield* announcing;
      yield* Effect.gen(function* () {
        const reconnecting = yield* Effect.forkChild(Connection.reconnect);
        yield* TestClock.adjust("90 millis");
        yield* source.announce(wallet);
        // 180 ms after the page loaded: later than one timeout, sooner than its own
        yield* TestClock.adjust("90 millis");
        yield* Deferred.succeed(answer, [alice]);
        assert.deepStrictEqual(
          yield* Fiber.join(reconnecting),
          connectedTo("test.wallet", [alice], 10),
        );
      }).pipe(app({ initial: stored, reconnectTimeout: "100 millis" }, source.layer));
    }),
  );

  it.effect("gives up at once when the list of wallets is fixed and has no such wallet", () =>
    Effect.gen(function* () {
      // no clock moves: a fixed list never has more
      assert.deepStrictEqual(yield* Connection.reconnect, disconnected);
    }).pipe(app({ initial: stored }, Wallets.of([]))),
  );

  it.effect("is disconnected when the wallet is there with no account", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet({ accounts: [] });
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Connection.reconnect, disconnected);
        assert.deepStrictEqual(yield* requests(wallet), ["eth_accounts"]);
        assert.deepStrictEqual(yield* listening(wallet), [0, 0, 0]);
      }).pipe(app({ initial: stored }, Wallets.of([wallet.wallet])));
    }).pipe(node()),
  );

  it.effect("is disconnected when the wallet fails, and never fails itself", () =>
    Effect.gen(function* () {
      const failing = [
        listed("test.wallet", scripted({ eth_accounts: refuses(4100) })),
        listed("test.wallet", scripted({ eth_accounts: gives([alice]) })),
        {
          id: "test.wallet",
          name: "Unloaded",
          provider: Effect.fail(
            new Signer.Error({ reason: { _tag: "Unknown" }, message: "No SDK" }),
          ),
        },
      ];
      for (const wallet of failing) {
        const state = yield* Connection.reconnect.pipe(
          app({ initial: stored }, Wallets.of([wallet])),
        );
        assert.deepStrictEqual(state, disconnected);
      }
    }),
  );

  it.effect("is one reconnection for all who ask at once", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet({ permitted: true });
      const source = yield* announcing;
      yield* Effect.gen(function* () {
        const first = yield* Effect.forkChild(Connection.reconnect);
        const second = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        // one who gives up takes it from nobody: a component that unmounts, say
        yield* Fiber.interrupt(first);
        yield* source.announce(wallet.wallet);
        const state = yield* Fiber.join(second);
        assert.deepStrictEqual(state, connectedTo("test.wallet", [alice]));
        assert.deepStrictEqual(yield* requests(wallet), ["eth_accounts", "eth_chainId"]);
        assert.deepStrictEqual(yield* listening(wallet), [1, 1, 1]);
        // and once it has ended, there is nothing to do again
        assert.deepStrictEqual(yield* Connection.reconnect, state);
      }).pipe(app({ initial: stored }, source.layer));
    }).pipe(node()),
  );

  it.effect("goes on when whoever asked gives up, as a component mounted twice does", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet({ permitted: true });
      const source = yield* announcing;
      yield* Effect.gen(function* () {
        const mounted = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        yield* Fiber.interrupt(mounted);
        assert.deepStrictEqual(yield* Connection.get, stored);
        yield* source.announce(wallet.wallet);
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [alice]));
      }).pipe(app({ initial: stored }, source.layer));
    }).pipe(node()),
  );

  it.effect("is still one, at whichever step whoever asked first gives up", () =>
    Effect.gen(function* () {
      const pause = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
      for (let steps = 1; steps <= 12; steps++) {
        const provider = scripted({ eth_accounts: () => Effect.never });
        yield* Effect.gen(function* () {
          const first = yield* Effect.forkChild(
            Effect.provideService(Connection.reconnect, Scheduler.MaxOpsBeforeYield, steps),
            { startImmediately: true },
          );
          yield* Fiber.interrupt(first);
          const second = yield* Effect.forkChild(Connection.reconnect);
          // each turn of a reconnection that goes on from the first one is as short as its own
          yield* Effect.repeat(pause, { times: 100 });
          assert.deepStrictEqual(asked(provider), ["eth_accounts"], `with turns of ${steps} steps`);
          yield* Fiber.interrupt(second);
        }).pipe(app({ initial: stored }, Wallets.of([listed("test.wallet", provider)])));
      }
    }),
  );

  it.effect("leaves a wallet the user connected meanwhile", () =>
    Effect.gen(function* () {
      const remembered = yield* testWallet();
      const picked = yield* testWallet({ accounts: [bob] });
      const source = yield* announcing;
      yield* Effect.gen(function* () {
        const reconnecting = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        const state = yield* Connection.connect({ ...picked.wallet, id: "other.wallet" });
        // the remembered wallet shows up after all: it is asked, and not connected
        yield* source.announce(remembered.wallet);
        assert.deepStrictEqual(yield* Fiber.join(reconnecting), state);
        assert.deepStrictEqual(yield* Connection.get, state);
        assert.deepStrictEqual(yield* listening(remembered), [0, 0, 0]);
        assert.deepStrictEqual(yield* listening(picked), [1, 1, 1]);
      }).pipe(app({ initial: stored }, source.layer));
    }).pipe(node()),
  );

  it.effect("does not take the place of a wallet that is being asked", () =>
    Effect.gen(function* () {
      const remembered = yield* testWallet({ permitted: true });
      const source = yield* announcing;
      // a wallet whose user answers when the test says so
      const answer = yield* Deferred.make<boolean>();
      const picked = listed(
        "picked.wallet",
        scripted({
          eth_requestAccounts: () =>
            Effect.flatMap(Deferred.await(answer), (yes) =>
              yes ? Effect.succeed([bob]) : Effect.fail({ code: 4001, message: "No" }),
            ),
          eth_chainId: gives("0xa"),
        }),
      );
      const during = (approve: boolean) =>
        Effect.gen(function* () {
          const reconnecting = yield* Effect.forkChild(Connection.reconnect);
          const connecting = yield* Effect.forkChild(Effect.exit(Connection.connect(picked)));
          yield* turn;
          // the remembered wallet confirms while the prompt of the other is open
          yield* source.announce(remembered.wallet);
          assert.deepStrictEqual<unknown>(yield* Fiber.join(reconnecting), {
            _tag: "Connecting",
            wallet: "picked.wallet",
            replaces: connectedTo("test.wallet", [alice]),
          });
          yield* Deferred.succeed(answer, approve);
          yield* Fiber.join(connecting);
          return yield* Connection.get;
        }).pipe(app({ initial: stored }, source.layer));
      // the user approves: the wallet they picked is the connected one
      assert.deepStrictEqual(yield* during(true), connectedTo("picked.wallet", [bob], 10));
      assert.deepStrictEqual(yield* listening(remembered), [0, 0, 0]);
    }).pipe(node()),
  );

  it.effect("is what a refused wallet leaves the app with", () =>
    Effect.gen(function* () {
      const remembered = yield* testWallet({ permitted: true });
      const source = yield* announcing;
      const refuse = yield* Deferred.make<void>();
      const picked = listed(
        "picked.wallet",
        scripted({
          eth_requestAccounts: () =>
            Effect.andThen(Deferred.await(refuse), Effect.fail({ code: 4001, message: "No" })),
        }),
      );
      yield* Effect.gen(function* () {
        const reconnecting = yield* Effect.forkChild(Connection.reconnect);
        const connecting = yield* Effect.forkChild(Effect.flip(Connection.connect(picked)));
        yield* turn;
        yield* source.announce(remembered.wallet);
        yield* Fiber.join(reconnecting);
        yield* Deferred.succeed(refuse, undefined);
        assert.strictEqual((yield* Fiber.join(connecting))._tag, "SignerRejected");
        // the state it had by then: the remembered wallet, confirmed meanwhile
        assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [alice]));
        assert.deepStrictEqual(yield* listening(remembered), [1, 1, 1]);
      }).pipe(app({ initial: stored }, source.layer));
    }).pipe(node()),
  );

  it.effect("stays disconnected when the user disconnected meanwhile", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      const source = yield* announcing;
      yield* Effect.gen(function* () {
        const reconnecting = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        yield* Connection.disconnect;
        yield* source.announce(wallet.wallet);
        assert.deepStrictEqual(yield* Fiber.join(reconnecting), leftTestWallet);
        assert.deepStrictEqual(yield* listening(wallet), [0, 0, 0]);
      }).pipe(app({ initial: stored }, source.layer));
    }).pipe(node()),
  );
});

// An extension starts slowly in a browser that was just opened.
describe("Connection.reconnect: a remembered wallet that is late", () => {
  /** A wallet that says nothing until `wake`, and then answers `eth_accounts` with `accounts`. */
  const slow = (accounts: Effect.Effect<unknown, unknown> = Effect.succeed([alice])) =>
    Effect.map(Deferred.make<void>(), (awake) => ({
      provider: scripted({
        eth_accounts: () => Effect.andThen(Deferred.await(awake), accounts),
        eth_requestAccounts: gives([alice]),
        eth_chainId: gives("0x1"),
      }),
      wake: Effect.andThen(Deferred.succeed(awake, undefined), turn),
    }));
  const opened = Effect.gen(function* () {
    const reconnecting = yield* Effect.forkChild(Connection.reconnect);
    yield* TestClock.adjust("4 seconds");
    assert.deepStrictEqual(yield* Fiber.join(reconnecting), disconnected);
  });

  it.effect("is connected when it shows up, with no prompt", () =>
    Effect.gen(function* () {
      const source = yield* announcing;
      const wallet = yield* testWallet({ permitted: true });
      yield* Effect.gen(function* () {
        const states = yield* watched;
        yield* opened;
        yield* TestClock.adjust("1 hour");
        yield* source.announce(wallet.wallet);
        yield* turn;
        assert.deepStrictEqual(states, [stored, disconnected, connectedTo("test.wallet", [alice])]);
        assert.deepStrictEqual(yield* requests(wallet), ["eth_accounts", "eth_chainId"]);
        assert.deepStrictEqual(yield* listening(wallet), [1, 1, 1]);
      }).pipe(app({ initial: stored }, source.layer));
    }).pipe(node()),
  );

  it.effect("is connected when it answers, and the page is shown nothing until then", () =>
    Effect.gen(function* () {
      const { provider, wake } = yield* slow();
      yield* Effect.gen(function* () {
        const states = yield* watched;
        yield* opened;
        yield* TestClock.adjust("1 hour");
        assert.deepStrictEqual(states, [stored, disconnected]);
        yield* wake;
        assert.deepStrictEqual(states.slice(2), [connectedTo("test.wallet", [alice])]);
        assert.notInclude(asked(provider), "eth_requestAccounts");
      }).pipe(app({ initial: stored }, Wallets.of([listed("test.wallet", provider)])));
    }),
  );

  it.effect("pays from no account that its user left meanwhile", () =>
    Effect.gen(function* () {
      const awake = yield* Deferred.make<void>();
      const provider = scripted({
        eth_accounts: () => Effect.as(Deferred.await(awake), [bob]),
        eth_chainId: gives("0x1"),
        eth_sendTransaction: gives(HASH),
      });
      yield* Effect.gen(function* () {
        const from = yield* Signer.address;
        assert.strictEqual(from, alice);
        yield* opened;
        yield* Deferred.succeed(awake, undefined);
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [bob]));
        const sender = yield* Signer.Sender;
        const error = yield* Effect.flip(sender.submit({ ...submission, from }));
        assert.strictEqual(tagged(error), "SignerError Unauthorized");
        assert.notInclude(asked(provider), "eth_sendTransaction");
        yield* sender.submit({ ...submission, from: bob });
        assert.include(asked(provider), "eth_sendTransaction");
      }).pipe(
        Effect.provide(Signer.connected()),
        app({ initial: stored }, Wallets.of([listed("test.wallet", provider)])),
      );
    }).pipe(node()),
  );

  it.effect("is left alone when it has no account to give, or fails", () =>
    Effect.gen(function* () {
      for (const answer of [Effect.succeed([]), Effect.fail({ code: -32603, message: "No" })]) {
        const { provider, wake } = yield* slow(answer);
        yield* Effect.gen(function* () {
          yield* opened;
          yield* wake;
          assert.deepStrictEqual(yield* Connection.get, disconnected);
          const before = asked(provider).length;
          yield* TestClock.adjust("1 hour");
          assert.strictEqual(asked(provider).length, before);
        }).pipe(app({ initial: stored }, Wallets.of([listed("test.wallet", provider)])));
      }
    }),
  );

  it.effect("keeps its place when the wallet around the page shows up after it", () =>
    Effect.gen(function* () {
      const source = yield* announcing;
      const wallet = yield* testWallet({ permitted: true });
      const host = scripted({ eth_accounts: gives([bob]), eth_chainId: gives("0x1") });
      yield* Effect.gen(function* () {
        yield* opened;
        yield* source.announce(wallet.wallet);
        yield* turn;
        yield* source.announce({ ...listed("host.wallet", host), host: true });
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [alice]));
        assert.deepStrictEqual(asked(host), []);
      }).pipe(app({ initial: stored }, source.layer));
    }).pipe(node()),
  );

  it.effect("is waited for still when the app reconnects again", () =>
    Effect.gen(function* () {
      const { provider, wake } = yield* slow();
      yield* Effect.gen(function* () {
        yield* opened;
        yield* Connection.reconnect;
        yield* Connection.reconnect;
        yield* TestClock.adjust("1 hour");
        yield* wake;
        assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [alice]));
        // Disconnected by its user, it is not.
        yield* Connection.disconnect;
        yield* Connection.reconnect;
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, leftTestWallet);
      }).pipe(app({ initial: stored }, Wallets.of([listed("test.wallet", provider)])));
    }),
  );

  it.effect("leaves the prompt of the wallet around the page alone", () =>
    Effect.gen(function* () {
      const source = yield* announcing;
      const { provider, wake } = yield* slow();
      const approved = yield* Deferred.make<void>();
      const host = scripted({
        eth_accounts: gives([]),
        eth_requestAccounts: () => Effect.as(Deferred.await(approved), [bob]),
        eth_chainId: gives("0x1"),
      });
      yield* Effect.gen(function* () {
        yield* source.announce(listed("test.wallet", provider));
        yield* opened;
        yield* source.announce({ ...listed("host.wallet", host), host: true });
        yield* turn;
        const connecting = { _tag: "Connecting", wallet: "host.wallet" } as const;
        assert.deepStrictEqual(yield* Connection.get, connecting);
        yield* wake;
        assert.deepStrictEqual(yield* Connection.get, connecting);
        yield* Deferred.succeed(approved, undefined);
        yield* turn;
        const hosted = { ...connectedTo("host.wallet", [bob]), host: true };
        assert.deepStrictEqual<unknown>(yield* Connection.get, hosted);
      }).pipe(app({ initial: stored }, source.layer));
    }),
  );

  it.effect("does not undo what the user did since", () =>
    Effect.gen(function* () {
      const other = scripted({ eth_requestAccounts: gives([bob]), eth_chainId: gives("0x1") });
      const acts = [
        Connection.disconnect,
        Connection.connect(listed("other.wallet", other)),
        // they look at another wallet, and have not answered it
        Effect.andThen(Effect.forkScoped(Connection.connect(silent())), turn),
        // nor did they connect it
        Effect.andThen(
          Effect.forkScoped(Connection.connect(silent())),
          Effect.andThen(turn, Connection.cancel),
        ),
      ];
      for (const act of acts) {
        const { provider, wake } = yield* slow();
        yield* Effect.gen(function* () {
          yield* opened;
          yield* act;
          const before = yield* Connection.get;
          yield* wake;
          assert.deepStrictEqual(yield* Connection.get, before);
          assert.strictEqual(provider.listenerCount("accountsChanged"), 0);
        }).pipe(app({ initial: stored }, Wallets.of([listed("test.wallet", provider)])));
      }
    }),
  );
});

describe("Connection.disconnect", () => {
  it.effect("stops listening to the wallet, and is disconnected", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      yield* Connection.connect(wallet.wallet);
      const states = yield* watched;
      yield* Connection.disconnect;
      yield* turn;
      assert.deepStrictEqual(states, [connectedTo("test.wallet", [alice]), leftTestWallet]);
      assert.deepStrictEqual(yield* listening(wallet), [0, 0, 0]);
      // the wallet is asked nothing: the app forgets it, and that is all
      assert.deepStrictEqual(yield* requests(wallet), ["eth_requestAccounts", "eth_chainId"]);
      // twice is once
      yield* Connection.disconnect;
      yield* turn;
      assert.strictEqual(states.length, 2);
    }).pipe(app(), node()),
  );

  it.effect("gives up the wallet that is being asked", () =>
    Effect.gen(function* () {
      const connecting = yield* Effect.forkChild(Connection.connect(silent()));
      yield* turn;
      yield* Connection.disconnect;
      yield* turn;
      assert.isTrue(interrupted(connecting));
      assert.deepStrictEqual(yield* Connection.get, { ...disconnected, left: "silent.wallet" });
    }).pipe(app()),
  );

  it.effect("forgets a connection that storage held", () =>
    Effect.gen(function* () {
      yield* Connection.disconnect;
      assert.deepStrictEqual(yield* Connection.get, leftTestWallet);
      assert.deepStrictEqual(yield* Connection.reconnect, leftTestWallet);
    }).pipe(app({ initial: stored })),
  );
});

describe("Connection.switchChain", () => {
  const optimism = Chain.make({
    id: 10,
    name: "OP Mainnet",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpc: { http: ["https://mainnet.optimism.io"] },
    explorers: [{ name: "Etherscan", url: "https://optimistic.etherscan.io" }],
  });
  const base = Chain.make({
    id: 8453,
    name: "Base",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpc: { http: ["https://mainnet.base.org"] },
  });

  it.effect("asks the wallet to change to a chain it knows", () =>
    Effect.gen(function* () {
      const asking = user();
      const wallet = yield* testWallet({ permitted: true, approve: asking.approve });
      yield* Connection.connect(wallet.wallet);
      yield* Connection.switchChain(10);
      assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [alice], 10));
      assert.deepStrictEqual((yield* wallet.requests).slice(2), [
        { method: "wallet_switchEthereumChain", params: [{ chainId: "0xa" }] },
        { method: "eth_chainId", params: [] },
      ]);
      assert.deepStrictEqual(asking.prompts, ["wallet_switchEthereumChain"]);
      // a `Chain` the wallet knows is not offered to it
      yield* Connection.switchChain(Chain.make({ ...optimism, id: 1 }));
      assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [alice], 1));
      assert.notInclude(yield* requests(wallet), "wallet_addEthereumChain");
    }).pipe(app(), node()),
  );

  it.effect("offers a chain the wallet does not know, when it is given as a Chain", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      yield* Connection.connect(wallet.wallet);
      yield* Connection.switchChain(base);
      assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [alice], 8453));
      assert.deepStrictEqual((yield* wallet.requests).slice(2), [
        { method: "wallet_switchEthereumChain", params: [{ chainId: "0x2105" }] },
        {
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: "0x2105",
              chainName: "Base",
              nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
              rpcUrls: ["https://mainnet.base.org"],
            },
          ],
        },
        { method: "wallet_switchEthereumChain", params: [{ chainId: "0x2105" }] },
        { method: "eth_chainId", params: [] },
      ]);
    }).pipe(app(), node()),
  );

  it.effect("reads that answer where Rabby puts it, inside an internal error", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet({ like: TestWallet.profiles.rabby });
      yield* Connection.connect(wallet.wallet);
      const unknown = yield* Effect.flip(Connection.switchChain(8453));
      assert.strictEqual(tagged(unknown), "SignerError UnknownChain");
      yield* Connection.switchChain(base);
      assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [alice], 8453));
    }).pipe(app(), node()),
  );

  it.effect("reads the invalid request of Rainbow, and its refusal of a chain", () =>
    Effect.gen(function* () {
      let answer = false;
      const wallet = yield* testWallet({
        like: TestWallet.profiles.rainbow,
        approve: ({ method }) => Effect.succeed(method !== "wallet_addEthereumChain" || answer),
      });
      yield* Connection.connect(wallet.wallet);
      const unknown = yield* Effect.flip(Connection.switchChain(8453));
      assert.strictEqual(tagged(unknown), "SignerError UnknownChain");
      const refused = yield* Effect.flip(Connection.switchChain(base));
      assert.strictEqual(tagged(refused), "SignerRejected");
      assert.strictEqual(refused.message, "The user refused to add chain 8453");
      answer = true;
      yield* Connection.switchChain(base);
      assert.deepStrictEqual(yield* Connection.get, connectedTo("test.wallet", [alice], 8453));
    }).pipe(app(), node()),
  );

  it.effect("says what the wallet said of a chain it was offered", () =>
    Effect.gen(function* () {
      const provider = on(1, {
        eth_requestAccounts: gives([alice]),
        // read as an unknown chain, for Rainbow: another wallet may mean something else
        wallet_switchEthereumChain: refuses(-32600, "Requests are paused"),
        wallet_addEthereumChain: gives(null),
      }).provider;
      yield* Connection.connect(listed("odd.wallet", provider));
      const error = yield* Effect.flip(Connection.switchChain(optimism));
      assert.strictEqual(tagged(error), "SignerError UnknownChain");
      assert.strictEqual(
        error.message,
        'The wallet does not know chain 10, after it was offered: "Requests are paused"',
      );
    }).pipe(app(), node()),
  );

  it.effect("names the explorer of a chain it offers", () =>
    Effect.gen(function* () {
      const provider = on(1, {
        eth_requestAccounts: gives([alice]),
        wallet_switchEthereumChain: refuses(4902, ""),
        wallet_addEthereumChain: gives(null),
      }).provider;
      yield* Connection.connect(listed("odd.wallet", provider));
      // offered, accepted, and still unknown: there is no third try
      const error = yield* Effect.flip(Connection.switchChain(optimism));
      assert.strictEqual(tagged(error), "SignerError UnknownChain");
      assert.strictEqual(error.message, "The wallet does not know chain 10, after it was offered");
      assert.deepStrictEqual(asked(provider).slice(2), [
        "wallet_switchEthereumChain",
        "wallet_addEthereumChain",
        "wallet_switchEthereumChain",
      ]);
      assert.deepStrictEqual(paramsOf(provider, "wallet_addEthereumChain"), [
        [
          {
            chainId: "0xa",
            chainName: "OP Mainnet",
            nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
            rpcUrls: ["https://mainnet.optimism.io"],
            blockExplorerUrls: ["https://optimistic.etherscan.io"],
          },
        ],
      ]);
    }).pipe(app()),
  );

  it.effect("is SignerRejected when Rainbow refuses a chain, with a code of its own", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet({
        like: TestWallet.profiles.rainbow,
        approve: user("wallet_addEthereumChain").approve,
      });
      yield* Connection.connect(wallet.wallet);
      const error = yield* Effect.flip(Connection.switchChain(base));
      assert.strictEqual(error._tag, "SignerRejected");
      assert.strictEqual(error.message, `The user refused to add chain ${base.id}`);
      assert.strictEqual(error._tag === "SignerRejected" && error.chainId, base.id);
    }).pipe(app(), node()),
  );

  it.effect("fails with UnknownChain for a chain the wallet does not know, given as an id", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      const before = yield* Connection.connect(wallet.wallet);
      const error = yield* Effect.flip(Connection.switchChain(8453));
      assert.strictEqual(tagged(error), "SignerError UnknownChain");
      assert.strictEqual(
        error._tag === "SignerError" && error.cause?._tag === "RpcError" && error.cause.code,
        4902,
      );
      assert.include(error.message, "The wallet does not know chain 8453");
      assert.deepStrictEqual(yield* Connection.get, before);
      assert.deepStrictEqual((yield* requests(wallet)).slice(2), ["wallet_switchEthereumChain"]);
    }).pipe(app(), node()),
  );

  it.effect("is SignerRejected when the user refuses to switch, or to add the chain", () =>
    Effect.gen(function* () {
      const switching = yield* testWallet({ approve: user("wallet_switchEthereumChain").approve });
      const adding = yield* testWallet({ approve: user("wallet_addEthereumChain").approve });
      const before = yield* Connection.connect(switching.wallet);
      const refused = yield* Effect.flip(Connection.switchChain(10));
      assert.strictEqual(refused._tag, "SignerRejected");
      assert.strictEqual(refused.message, "The user refused to switch to chain 10");
      assert.strictEqual(refused._tag === "SignerRejected" && refused.chainId, 10);
      assert.deepStrictEqual(yield* Connection.get, before);
      yield* Connection.connect(adding.wallet);
      const unadded = yield* Effect.flip(Connection.switchChain(base));
      assert.strictEqual(unadded._tag === "SignerRejected" && unadded.chainId, base.id);
      assert.deepStrictEqual((yield* requests(adding)).slice(2), [
        "wallet_switchEthereumChain",
        "wallet_addEthereumChain",
      ]);
      assert.deepStrictEqual(yield* Connection.get, before);
    }).pipe(app(), node()),
  );

  it.effect("fails with Disconnected when no wallet is connected", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Connection.switchChain(10));
      assert.strictEqual(tagged(error), "SignerError Disconnected");
      assert.strictEqual(error.message, "No wallet is connected");
    }).pipe(app()),
  );

  it.effect("has the chain of a wallet that switches and says nothing", () =>
    Effect.gen(function* () {
      // no `chainChanged`: the state is what the wallet answers afterwards
      const { provider } = on(1, { eth_requestAccounts: gives([alice]) });
      yield* Connection.connect(listed("quiet.wallet", provider));
      yield* Connection.switchChain(10);
      assert.deepStrictEqual(yield* Connection.get, connectedTo("quiet.wallet", [alice], 10));
    }).pipe(app()),
  );

  it.effect("fails with ChainMismatch when the wallet says yes and stays where it is", () =>
    Effect.gen(function* () {
      const { provider } = on(1, { eth_requestAccounts: gives([alice]) }, () => 137);
      yield* Connection.connect(listed("odd.wallet", provider));
      const error = yield* Effect.flip(Connection.switchChain(10));
      assert.strictEqual(tagged(error), "SignerError ChainMismatch");
      assert.strictEqual(
        error.message,
        "The wallet said it switched to chain 10, and it is on chain 137",
      );
      // the state is where the wallet is
      assert.deepStrictEqual(yield* Connection.get, connectedTo("odd.wallet", [alice], 137));
    }).pipe(app()),
  );

  it.effect("waits two seconds for a wallet that says yes before it has moved", () =>
    Effect.gen(function* () {
      const { provider, state } = on(1, {
        eth_requestAccounts: gives([alice]),
        wallet_switchEthereumChain: gives(null),
      });
      yield* Connection.connect(listed("slow.wallet", provider));
      const switching = yield* Effect.forkChild(Connection.switchChain(10));
      yield* turn;
      state.chainId = 10;
      yield* TestClock.adjust("1 second");
      yield* Fiber.join(switching);
      assert.deepStrictEqual(yield* Connection.get, connectedTo("slow.wallet", [alice], 10));
    }).pipe(app()),
  );

  describe("while a payment waits in the wallet", () => {
    /** A wallet that sends on the chain it is on when its user approves, as Rainbow does. */
    const rainbow = Effect.gen(function* () {
      const approval = yield* Deferred.make<void>();
      const sent: Array<number> = [];
      const { provider, state } = on(1, {
        eth_requestAccounts: gives([alice]),
        eth_sendTransaction: () =>
          Effect.map(Deferred.await(approval), () => {
            sent.push(state.chainId);
            return HASH;
          }),
      });
      yield* Connection.connect(listed("me.rainbow", provider));
      return { approve: Deferred.succeed(approval, undefined), provider, sent };
    });
    const pay = Effect.flatMap(Signer.Sender, (sender) => sender.submit(submission));

    it.effect("does not move it: the payment would go out on the other chain", () =>
      Effect.gen(function* () {
        const { approve, provider, sent } = yield* rainbow;
        const paying = yield* Effect.forkChild(pay);
        yield* turn;
        for (const chain of [10, optimism]) {
          const error = yield* Effect.flip(Connection.switchChain(chain));
          assert.strictEqual(tagged(error), "SignerError RequestPending");
          assert.include(error.message, "still asks its user to sign for chain 1");
        }
        assert.notInclude(asked(provider), "wallet_switchEthereumChain");
        // The chain it is on is no other one, and nobody is made to wait for it.
        yield* Connection.switchChain(1);
        yield* approve;
        yield* Fiber.join(paying);
        assert.deepStrictEqual(sent, [1]);
        // Nothing waits any more.
        yield* Connection.switchChain(10);
        assert.deepStrictEqual(yield* Connection.get, connectedTo("me.rainbow", [alice], 10));
      }).pipe(Effect.provide(Signer.connected()), app(), node()),
    );

    it.effect("nor for one that the page gave up, or that another signer asked", () =>
      Effect.gen(function* () {
        const { approve, provider, sent } = yield* rainbow;
        const paying = yield* Effect.forkChild(
          pay.pipe(Effect.provide(Signer.wallet(provider), { local: true })),
        );
        yield* turn;
        yield* Fiber.interrupt(paying);
        const error = yield* Effect.flip(Connection.switchChain(10));
        assert.strictEqual(tagged(error), "SignerError RequestPending");
        yield* approve;
        yield* turn;
        assert.deepStrictEqual(sent, [1]);
      }).pipe(app(), node()),
    );
  });

  describe("while the wallet asks its user to go there", () => {
    /** A wallet that shows each switch until its user answers it, and sends at once. */
    const asking = Effect.gen(function* () {
      const answers: Array<(taken: boolean) => void> = [];
      const sent: Array<number> = [];
      const { provider, state } = on(1, {
        eth_requestAccounts: gives([alice]),
        wallet_switchEthereumChain: ([{ chainId }]) =>
          Effect.callback<null, unknown>((resume) => {
            answers.push((taken) => {
              if (taken) state.chainId = Number(chainId);
              resume(taken ? Effect.succeed(null) : Effect.fail({ code: 4001, message: "no" }));
            });
          }),
        eth_sendTransaction: () =>
          Effect.sync(() => {
            sent.push(state.chainId);
            return HASH;
          }),
      });
      yield* Connection.connect(listed("me.rainbow", provider));
      return { answers, provider, sent, state };
    });
    const pay = (chainId: number) =>
      Effect.flatMap(Signer.Sender, (sender) => sender.submit({ ...submission, chainId }));
    const switches = (provider: Parameters<typeof asked>[0]) =>
      asked(provider).filter((method) => method === "wallet_switchEthereumChain").length;

    it.effect(
      "a payment for another chain is refused at once, whichever signer it is asked of",
      () =>
        Effect.gen(function* () {
          const { answers, provider, sent } = yield* asking;
          const moving = yield* Effect.forkChild(Connection.switchChain(10));
          yield* turn;
          const another = Effect.provide(pay(1), Signer.wallet(provider), { local: true });
          for (const paying of [pay(1), another]) {
            const fiber = yield* Effect.forkChild(Effect.flip(paying));
            yield* turn;
            if (fiber.pollUnsafe() === undefined) assert.fail("it was not refused: it still waits");
            const error = yield* Fiber.join(fiber);
            assert.strictEqual(tagged(error), "SignerError RequestPending");
            assert.include(error.message, "still asks its user to go to chain 10");
          }
          assert.notInclude(asked(provider), "eth_sendTransaction");
          // Answered, it is as any other: the wallet is brought back for it.
          answers[0]!(true);
          yield* Fiber.join(moving);
          const paying = yield* Effect.forkChild(pay(1));
          yield* turn;
          answers[1]!(true);
          yield* Fiber.join(paying);
          assert.deepStrictEqual(sent, [1]);
        }).pipe(Effect.provide(Signer.connected()), app(), node()),
    );

    it.effect("a payment for that chain waits, and asks for no other switch", () =>
      Effect.gen(function* () {
        const { answers, provider, sent } = yield* asking;
        const moving = yield* Effect.forkChild(Connection.switchChain(10));
        yield* turn;
        const paying = yield* Effect.forkChild(pay(10));
        yield* turn;
        assert.notInclude(asked(provider), "eth_sendTransaction");
        answers[0]!(true);
        yield* Fiber.join(moving);
        yield* Fiber.join(paying);
        assert.deepStrictEqual(sent, [10]);
        assert.strictEqual(switches(provider), 1);
      }).pipe(Effect.provide(Signer.connected()), app(), node(10)),
    );

    it.effect("the app that gave it up has not closed it: refused until its user answers", () =>
      Effect.gen(function* () {
        const { answers, sent } = yield* asking;
        const moving = yield* Effect.forkChild(Connection.switchChain(10));
        yield* turn;
        yield* Fiber.interrupt(moving);
        const error = yield* Effect.flip(pay(1));
        assert.strictEqual(tagged(error), "SignerError RequestPending");
        answers[0]!(false);
        yield* turn;
        yield* pay(1);
        assert.deepStrictEqual(sent, [1]);
      }).pipe(Effect.provide(Signer.connected()), app(), node()),
    );

    it.effect("neither can the app go back: agreed to later, the first would undo it", () =>
      Effect.gen(function* () {
        const { answers, provider } = yield* asking;
        const moving = yield* Effect.forkChild(Connection.switchChain(10));
        yield* turn;
        for (const givenUp of [false, true]) {
          if (givenUp) yield* Fiber.interrupt(moving);
          const back = yield* Effect.forkChild(Effect.flip(Connection.switchChain(1)));
          yield* turn;
          if (back.pollUnsafe() === undefined) assert.fail("it was not refused: it still waits");
          assert.strictEqual(tagged(yield* Fiber.join(back)), "SignerError RequestPending");
        }
        assert.strictEqual(switches(provider), 1);
        answers[0]!(false);
        yield* turn;
        const back = yield* Effect.forkChild(Connection.switchChain(1));
        yield* turn;
        answers[1]!(true);
        yield* Fiber.join(back);
      }).pipe(app(), node()),
    );

    it.effect("a wallet that is there and never answered takes a payment for that chain", () =>
      Effect.gen(function* () {
        const { answers, sent, state } = yield* asking;
        const moving = yield* Effect.forkChild(Connection.switchChain(10));
        yield* turn;
        yield* Fiber.interrupt(moving);
        state.chainId = 10;
        yield* pay(10);
        assert.deepStrictEqual(sent, [10]);
        assert.strictEqual(tagged(yield* Effect.flip(pay(1))), "SignerError RequestPending");
        // Its user goes on to another chain by hand: nothing is left to agree to.
        state.chainId = 137;
        const paying = yield* Effect.forkChild(pay(1));
        yield* turn;
        answers[1]!(true);
        yield* Fiber.join(paying);
        assert.deepStrictEqual(sent, [10, 1]);
      }).pipe(Effect.provide(Signer.connected()), app(), node(10)),
    );

    it.effect("a chain is offered to nobody once the app gave the switch up", () =>
      Effect.gen(function* () {
        const unknown = yield* Deferred.make<void>();
        const { provider } = on(1, {
          eth_requestAccounts: gives([alice]),
          wallet_switchEthereumChain: () =>
            Effect.andThen(Deferred.await(unknown), Effect.fail({ code: 4902, message: "" })),
          wallet_addEthereumChain: gives(null),
        });
        yield* Connection.connect(listed("odd.wallet", provider));
        const moving = yield* Effect.forkChild(Connection.switchChain(optimism));
        yield* turn;
        yield* Fiber.interrupt(moving);
        yield* Deferred.succeed(unknown, undefined);
        yield* turn;
        assert.notInclude(asked(provider), "wallet_addEthereumChain");
      }).pipe(app()),
    );
  });

  it.effect("fails as a value for any other answer", () =>
    Effect.gen(function* () {
      const { provider } = on(1, {
        eth_requestAccounts: gives([alice]),
        wallet_switchEthereumChain: refuses(4900),
      });
      yield* Connection.connect(listed("odd.wallet", provider));
      const error = yield* Effect.flip(Connection.switchChain(10));
      assert.strictEqual(tagged(error), "SignerError Disconnected");
      assert.include(error.message, "The wallet could not switch to chain 10");
    }).pipe(app()),
  );
});

describe("Connection.watchAsset", () => {
  const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as Address.Address;
  const usdc = { type: "ERC20", options: { address: USDC, symbol: "USDC", decimals: 6 } } as const;

  it.effect("asks the connected wallet to show a token, and gives nothing", () =>
    Effect.gen(function* () {
      const asking = user();
      const wallet = yield* testWallet({ approve: asking.approve });
      const state = yield* Connection.connect(wallet.wallet);
      assert.isUndefined(yield* Connection.watchAsset(usdc));
      // the params go by name, with the address in EIP-55
      assert.deepStrictEqual((yield* wallet.requests).slice(2), [
        {
          method: "wallet_watchAsset",
          params: {
            type: "ERC20",
            options: { ...usdc.options, address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" },
          },
        },
      ]);
      assert.deepStrictEqual(asking.prompts, ["eth_requestAccounts", "wallet_watchAsset"]);
      assert.deepStrictEqual(yield* Connection.get, state);
    }).pipe(app(), node()),
  );

  it.effect("is the same on every wallet read: Rabby takes the token and answers nothing", () =>
    Effect.gen(function* () {
      // the account of a Safe is a contract, and there is no node to put one on here
      const { safe: _, ...others } = TestWallet.profiles;
      for (const like of Object.values(others)) {
        const wallet = yield* testWallet({ like });
        yield* Connection.connect(wallet.wallet);
        assert.isUndefined(yield* Connection.watchAsset(usdc), like._tag);
        const no = yield* testWallet({ like, approve: user("wallet_watchAsset").approve });
        yield* Connection.connect(no.wallet);
        const refused = yield* Effect.flip(Connection.watchAsset(usdc));
        assert.strictEqual(refused._tag, "SignerRejected", like._tag);
        assert.strictEqual(refused.message, "The user refused to add the token");
      }
    }).pipe(app(), node()),
  );

  it.effect("reads what the wallet answers", () =>
    Effect.gen(function* () {
      const answering = (answer: ReturnType<typeof gives>) =>
        Effect.gen(function* () {
          const { provider } = on(1, {
            eth_requestAccounts: gives([alice]),
            wallet_watchAsset: answer,
          });
          yield* Connection.connect(listed("odd.wallet", provider));
          return yield* Effect.match(Connection.watchAsset(usdc), {
            onSuccess: () => "taken",
            onFailure: tagged,
          });
        });
      for (const taken of [true, null, undefined, "ok", {}]) {
        assert.strictEqual(yield* answering(gives(taken)), "taken", JSON.stringify(taken));
      }
      assert.strictEqual(yield* answering(gives(false)), "SignerRejected");
      assert.strictEqual(yield* answering(refuses(4001)), "SignerRejected");
      assert.strictEqual(yield* answering(refuses(-32601)), "SignerError Unsupported");
      assert.strictEqual(yield* answering(refuses(4900)), "SignerError Disconnected");
      assert.strictEqual(yield* answering(refuses(-32602)), "SignerError Unknown");
    }).pipe(app()),
  );

  it.effect("a token that cannot be written is a failure, and the wallet is not asked", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      yield* Connection.connect(wallet.wallet);
      const address = "0x12" as Address.Address;
      const error = yield* Effect.flip(
        Connection.watchAsset({ type: "ERC20", options: { address } }),
      );
      assert.strictEqual(tagged(error), "SignerError Unknown");
      const cause = error._tag === "SignerError" ? error.cause : undefined;
      assert.strictEqual(cause?._tag === "CodecError" && cause.on, "params");
      assert.notInclude(
        (yield* wallet.requests).map(({ method }) => method),
        "wallet_watchAsset",
      );
    }).pipe(app(), node()),
  );

  it.effect("no words of a node are read in the answer: a token is not a transaction", () =>
    Effect.gen(function* () {
      const { provider } = on(1, {
        eth_requestAccounts: gives([alice]),
        wallet_watchAsset: refuses(-32603, "Token already known"),
      });
      yield* Connection.connect(listed("odd.wallet", provider));
      const error = yield* Effect.flip(Connection.watchAsset(usdc));
      assert.strictEqual(tagged(error), "SignerError Unknown");
    }).pipe(app()),
  );

  it.effect("waits for the user, and stops when it is interrupted", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet({ silent: ["wallet_watchAsset"] });
      yield* Connection.connect(wallet.wallet);
      const asking = yield* Effect.forkChild(Connection.watchAsset(usdc));
      yield* turn;
      yield* Connection.disconnect;
      yield* TestClock.adjust("10 minutes");
      assert.isUndefined(asking.pollUnsafe());
      yield* Fiber.interrupt(asking);
      assert.isTrue(Exit.hasInterrupts(asking.pollUnsafe()!));
    }).pipe(app(), node()),
  );

  it.effect("fails with Disconnected when no wallet is connected", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Connection.watchAsset(usdc));
      assert.strictEqual(tagged(error), "SignerError Disconnected");
    }).pipe(app()),
  );
});

describe("Connection: a chain changed for a signature", () => {
  const permit = (chainId: number) =>
    ({
      domain: { chainId },
      types: { Note: [{ name: "text", type: "string" }] },
      primaryType: "Note",
      message: { text: "hello" },
    }) as const;

  /** Signs typed data for a chain with the connected wallet, which goes there first. */
  const signFor = (chainId: number) => Signer.signTypedData(permit(chainId));

  /** An app that signs with the wallet it is connected to, and one that sends with it too. */
  const connection = Layer.provideMerge(Connection.layer(), Wallets.of([]));
  const signing = Effect.provide(Layer.provideMerge(SignOnly.connected(), connection));
  const sending = Effect.provide(Layer.provideMerge(Signer.connected(), connection));

  /** A wallet on mainnet that says `chainChanged` only when the test does. */
  const quiet = (switching?: (asked: number) => number) =>
    on(
      1,
      { eth_requestAccounts: gives([alice]), eth_signTypedData_v4: gives(`0x${"11".repeat(65)}`) },
      switching,
    );

  const chainOf = Effect.map(Connection.get, (state) =>
    state._tag === "Connected" ? state.chainId : undefined,
  );

  /** The chains of the states, each time one comes. */
  const chains = (states: ReadonlyArray<Connection.State>) =>
    states.map((state) => (state._tag === "Connected" ? state.chainId : state._tag));

  it.effect("has the chain of a wallet that is brought back at once, and says nothing", () =>
    Effect.gen(function* () {
      const { provider } = quiet();
      yield* Connection.connect(listed("quiet.wallet", provider));
      const states = yield* watched;
      yield* Connection.switchChain(10);
      yield* turn;
      yield* signFor(1);
      assert.strictEqual(yield* chainOf, 1);
      yield* turn;
      assert.deepStrictEqual(chains(states), [1, 10, 1]);
      // the state costs no request: these are those of the switch, and of the signature
      assert.deepStrictEqual(asked(provider).slice(2), [
        "wallet_switchEthereumChain",
        "eth_chainId",
        "eth_chainId",
        "wallet_switchEthereumChain",
        "eth_chainId",
        "eth_signTypedData_v4",
      ]);
    }).pipe(signing),
  );

  it.effect("has it too with the signer that sends", () =>
    Effect.gen(function* () {
      const { provider } = quiet();
      yield* Connection.connect(listed("quiet.wallet", provider));
      yield* Connection.switchChain(10);
      yield* signFor(1);
      assert.strictEqual(yield* chainOf, 1);
    }).pipe(sending),
  );

  it.effect("gives each chain once with a wallet that says each change", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      yield* Connection.connect(wallet.wallet);
      const states = yield* watched;
      yield* Connection.switchChain(10);
      yield* turn;
      // the node of this test signs nothing: the wallet has switched by then
      yield* Effect.exit(signFor(1));
      yield* turn;
      // the user, in the wallet
      yield* wallet.setChain(10);
      assert.strictEqual(yield* chainOf, 10);
      yield* turn;
      assert.deepStrictEqual(chains(states), [1, 10, 1, 10]);
      const count = (yield* requests(wallet)).filter((method) => method === "eth_chainId").length;
      // connect, the switch, and before and after that of the signature
      assert.strictEqual(count, 4);
    }).pipe(signing, node()),
  );

  it.effect("is not undone by a chainChanged that comes late, for the chain before", () =>
    Effect.gen(function* () {
      const { provider } = quiet();
      yield* Connection.connect(listed("late.wallet", provider));
      yield* Connection.switchChain(10);
      yield* signFor(1);
      const states = yield* watched;
      const before = asked(provider).length;
      provider.emit("chainChanged", "0xa");
      yield* turn;
      provider.emit("chainChanged", "0x1");
      yield* turn;
      assert.deepStrictEqual(chains(states), [1]);
      // the first event was doubted, the second was not
      assert.deepStrictEqual(asked(provider).slice(before), ["eth_chainId"]);
    }).pipe(signing),
  );

  it.effect("nor by two of them, when three switches wait for their events", () =>
    Effect.gen(function* () {
      const { provider } = quiet();
      yield* Connection.connect(listed("late.wallet", provider));
      for (const chainId of [10, 8453, 1]) yield* Connection.switchChain(chainId);
      const states = yield* watched;
      const before = asked(provider).length;
      for (const chainId of ["0xa", "0x2105", "0x1"]) {
        provider.emit("chainChanged", chainId);
        yield* turn;
      }
      assert.deepStrictEqual(chains(states), [1]);
      // the first two were doubted, the last one was not
      assert.deepStrictEqual(asked(provider).slice(before), ["eth_chainId", "eth_chainId"]);
    }).pipe(signing),
  );

  it.effect("follows the user again after a switch the wallet said nothing of", () =>
    Effect.gen(function* () {
      const { provider, state } = quiet();
      yield* Connection.connect(listed("quiet.wallet", provider));
      yield* Connection.switchChain(10);
      yield* signFor(1);
      const before = asked(provider).length;
      for (const [chainId, hex] of [
        [10, "0xa"],
        [8453, "0x2105"],
      ] as const) {
        state.chainId = chainId;
        provider.emit("chainChanged", hex);
        yield* turn;
        assert.strictEqual(yield* chainOf, chainId);
      }
      // asked at the first event, and believed from then on
      assert.deepStrictEqual(asked(provider).slice(before), ["eth_chainId"]);
    }).pipe(signing),
  );

  it.effect(
    "asks nothing at an event once the wallet has said its last switch, or is another",
    () =>
      Effect.gen(function* () {
        const said = quiet().provider;
        yield* Connection.connect(listed("late.wallet", said));
        yield* Connection.switchChain(10);
        said.emit("chainChanged", "0xa");
        said.emit("chainChanged", "0x2105");
        assert.strictEqual(yield* chainOf, 8453);
        // it leaves with a switch it said nothing of, which is no doubt on the next wallet
        yield* Connection.switchChain(1);
        const next = quiet().provider;
        yield* Connection.connect(listed("next.wallet", next));
        next.emit("chainChanged", "0x2105");
        assert.strictEqual(yield* chainOf, 8453);
      }).pipe(signing),
  );

  it.effect("keeps what the wallet says while it is asked about the event before", () =>
    Effect.gen(function* () {
      const answer = yield* Deferred.make<string>();
      const answers = [Effect.succeed("0x1"), Effect.succeed("0xa"), Deferred.await(answer)];
      const provider = scripted({
        eth_requestAccounts: gives([alice]),
        eth_chainId: () => answers.shift() ?? Effect.never,
        wallet_switchEthereumChain: gives(null),
      });
      yield* Connection.connect(listed("slow.wallet", provider));
      yield* Connection.switchChain(10);
      // the user goes to Base, and back to mainnet before the wallet has answered
      provider.emit("chainChanged", "0x2105");
      yield* turn;
      provider.emit("chainChanged", "0x1");
      yield* Deferred.succeed(answer, "0x2105");
      yield* turn;
      assert.strictEqual(yield* chainOf, 1);
    }).pipe(signing),
  );

  it.effect("believes the event of a wallet that does not say where it is", () =>
    Effect.gen(function* () {
      let mute = false;
      const state = { chainId: 1 };
      const provider = scripted({
        eth_requestAccounts: gives([alice]),
        eth_chainId: () =>
          mute
            ? Effect.fail({ code: -32603, message: "busy" })
            : Effect.succeed(`0x${state.chainId.toString(16)}`),
        wallet_switchEthereumChain: ([{ chainId }]) =>
          Effect.sync(() => {
            state.chainId = Number(chainId);
            return null;
          }),
      });
      yield* Connection.connect(listed("busy.wallet", provider));
      yield* Connection.switchChain(10);
      mute = true;
      provider.emit("chainChanged", "0x2105");
      yield* turn;
      assert.strictEqual(yield* chainOf, 8453);
    }).pipe(signing),
  );

  /** A wallet that switched to Optimism and said nothing of it, and answers no request since. */
  const stuck = Effect.gen(function* () {
    const answers = ["0x1", "0xa"].map((chainId) => Effect.succeed(chainId));
    const { provider } = on(1, {
      eth_requestAccounts: gives([alice]),
      eth_chainId: () => answers.shift() ?? Effect.never,
    });
    yield* Connection.connect(listed("stuck.wallet", provider));
    yield* Connection.switchChain(10);
    return provider;
  });

  it.effect("believes the event of a wallet that never answers, after 3 seconds", () =>
    Effect.gen(function* () {
      const provider = yield* stuck;
      provider.emit("chainChanged", "0x2105");
      yield* TestClock.adjust("2900 millis");
      assert.strictEqual(yield* chainOf, 10);
      yield* TestClock.adjust("100 millis");
      assert.strictEqual(yield* chainOf, 8453);
      // and from then on, what the wallet says is believed at once
      provider.emit("chainChanged", "0x1");
      assert.strictEqual(yield* chainOf, 1);
    }).pipe(signing),
  );

  it.effect("gives up asking a wallet that never answers when the app disconnects", () => {
    const logs: Array<string> = [];
    return Effect.gen(function* () {
      const provider = yield* stuck;
      provider.emit("chainChanged", "0x2105");
      yield* turn;
      const before = logs.length;
      yield* Connection.disconnect;
      yield* turn;
      // no time has passed: the request was given up, and did not run out of it
      const given = logs.slice(before);
      assert.strictEqual(given.length, 1);
      assert.include(given[0], "eth_chainId");
      assert.include(given[0], "outcome=interrupted");
      yield* TestClock.adjust("10 seconds");
      assert.deepStrictEqual(yield* Connection.get, {
        _tag: "Disconnected",
        left: "stuck.wallet",
      });
    }).pipe(
      signing,
      Effect.provide(
        Logger.layer([Logger.map(Logger.formatLogFmt, (line) => void logs.push(line))]),
      ),
      Effect.provideService(References.MinimumLogLevel, "Debug"),
    );
  });

  it.effect("ends on the chain the wallet is on after two switches at once, in both orders", () =>
    Effect.gen(function* () {
      for (const button of ["first", "second"] as const) {
        const silentOne = quiet();
        const speaking = yield* testWallet({ chains: [1, 10, 8453] });
        for (const wallet of [
          { ...listed("quiet.wallet", silentOne.provider), provided: silentOne.provider },
          { ...speaking.wallet, provided: speaking.provider },
        ]) {
          yield* Connection.connect(wallet);
          const page = Effect.exit(Connection.switchChain(10));
          const signature = Effect.exit(signFor(8453));
          yield* Effect.all(button === "first" ? [page, signature] : [signature, page], {
            concurrency: "unbounded",
          });
          yield* turn;
          const on = yield* Effect.promise(() =>
            wallet.provided.request({ method: "eth_chainId" }),
          );
          assert.strictEqual(yield* chainOf, Number(on), `${wallet.id}, the button ${button}`);
        }
      }
    }).pipe(signing, node()),
  );

  it.effect("has where the wallet is when it says yes and goes elsewhere, or stays", () =>
    Effect.gen(function* () {
      for (const [there, expected] of [
        [() => 1, 1],
        [() => 137, 137],
      ] as const) {
        const { provider } = quiet(there);
        yield* Connection.connect(listed("odd.wallet", provider));
        const failing = yield* Effect.forkChild(Effect.flip(signFor(10)));
        yield* turn;
        // one that has not moved is given two seconds
        if (expected === 1) yield* TestClock.adjust("2 seconds");
        assert.strictEqual(
          tagged((yield* Fiber.join(failing)) as never),
          "SignerError ChainMismatch",
        );
        assert.strictEqual(yield* chainOf, expected);
      }
    }).pipe(signing),
  );

  it.effect("has the chain a signature found the wallet on, and leaves it there", () =>
    Effect.gen(function* () {
      const { provider, state } = quiet();
      yield* Connection.connect(listed("quiet.wallet", provider));
      // the user changes chain, and the wallet does not say so
      state.chainId = 10;
      yield* signFor(10);
      assert.strictEqual(yield* chainOf, 10);
      assert.notInclude(asked(provider), "wallet_switchEthereumChain");
    }).pipe(signing),
  );

  it.effect("changes nothing once another wallet is the connected one", () =>
    Effect.gen(function* () {
      const answer = yield* Deferred.make<string>();
      let held = false;
      const provider = scripted({
        eth_requestAccounts: gives([alice]),
        eth_chainId: () => (held ? Deferred.await(answer) : Effect.succeed("0x1")),
      });
      yield* Connection.connect(listed("slow.wallet", provider));
      held = true;
      const signature = yield* Effect.forkChild(Effect.exit(signFor(10)));
      yield* turn;
      const { provider: next } = quiet();
      const state = yield* Connection.connect(listed("next.wallet", next));
      yield* Deferred.succeed(answer, "0x2105");
      yield* Fiber.join(signature);
      assert.deepStrictEqual(yield* Connection.get, state);
    }).pipe(signing),
  );
});

describe("Connection.layer", () => {
  it.effect("starts disconnected", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Connection.get, disconnected);
      assert.deepStrictEqual(yield* watched, [disconnected]);
    }).pipe(app()),
  );

  it.effect("starts from what storage held: a connection is to be confirmed", () =>
    Effect.gen(function* () {
      const from = (initial: Connection.State) => Connection.get.pipe(app({ initial }));
      assert.deepStrictEqual(yield* from(stored), stored);
      assert.deepStrictEqual(
        yield* from({ ...stored, _tag: "Connected", accounts: [alice] }),
        stored,
      );
      assert.deepStrictEqual(yield* from(disconnected), disconnected);
      assert.deepStrictEqual(yield* from(leftTestWallet), leftTestWallet);
      // nobody is being asked when a page loads: the wallet is one to ask
      const connecting = { _tag: "Connecting", wallet: "other.wallet" } as const;
      assert.deepStrictEqual(yield* from(connecting), { ...disconnected, asked: "other.wallet" });
      assert.deepStrictEqual(yield* from({ ...connecting, replaces: stored }), {
        ...stored,
        asked: "other.wallet",
      });
    }),
  );

  it.effect("starts disconnected from a state of another shape, as JSON.parse may give one", () =>
    Effect.gen(function* () {
      const older = JSON.parse(`{"status":"disconnected"}`) as Connection.State;
      const connection = Effect.provide(Connection.get, Connection.layer({ initial: older }));
      assert.deepStrictEqual(yield* connection, disconnected);
      assert.strictEqual(Connection.toCookie(older), Connection.toCookie(disconnected));
    }).pipe(Effect.provide(Wallets.of([]))),
  );

  it.effect("gives the state now to whoever subscribes late", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      const state = yield* Connection.connect(wallet.wallet);
      assert.deepStrictEqual(yield* watched, [state]);
    }).pipe(app(), node()),
  );

  it.effect("stops listening, and asking, when its scope closes", () =>
    Effect.gen(function* () {
      const wallet = yield* testWallet();
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(
        Connection.layer().pipe(Layer.provide(Wallets.of([]))),
        scope,
      );
      yield* Effect.provide(Connection.connect(wallet.wallet), context);
      assert.deepStrictEqual(yield* listening(wallet), [1, 1, 1]);
      const connecting = yield* Effect.forkChild(
        Effect.provide(Connection.connect(silent()), context),
      );
      yield* turn;
      yield* Scope.close(scope, Exit.void);
      yield* turn;
      assert.deepStrictEqual(yield* listening(wallet), [0, 0, 0]);
      assert.isTrue(interrupted(connecting));
    }).pipe(node()),
  );
});
