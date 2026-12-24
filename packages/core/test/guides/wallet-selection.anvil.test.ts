import { assert } from "@effect/vitest";
import { Cause, Effect, Exit, Layer, Stream } from "effect";
import { Connection, Signer, Tx, Wallets } from "../../src/index.ts";
import { Eth, Wallet } from "../../src/rpc.ts";
import { MockProvider, TestWallet } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import { announcing } from "../wallets/app.ts";
import { asked, ethect, eventually, last } from "./ethect.ts";

// The guide `guides/wallet-selection`, run without React. What the page's hooks and click
// handlers do is run as the page has it: the layers, the runtime and the `run` of its
// `ethect.tsx` are in `./ethect.ts`, with the wallets of a test in place of those of a browser.
// The component itself is compiled by the snippet gate of the docs app, and never rendered.

const ANVIL = 31337;

// --- `connect.tsx`, as the page has it ---------------------------------------------------------

const connect = (wallet: Wallets.Wallet) =>
  Connection.connect(wallet).pipe(
    Effect.map((state) => `Connected as ${state.accounts[0]}`),
    Effect.catchTag("SignerRejected", () => Effect.succeed("You refused the connection")),
    Effect.catch((error) => Effect.succeed(error.message)), // every failure has a message
  );

/** A wallet that opens its prompt, and whose user never answers. */
const silent: Wallets.Wallet = {
  id: "silent.wallet",
  name: "Silent",
  provider: Effect.succeed(
    MockProvider.make([MockProvider.handler(Wallet.requestAccounts, () => Effect.never)]),
  ),
};

const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

/** The state of a connection to the wallet of the test. */
const connected = (
  accounts: Connection.Connected["accounts"],
  chainId: number,
): Connection.Connected => ({ status: "connected", wallet: "test.wallet", accounts, chainId });

anvil("guide: let the user pick a wallet", (it) => {
  it.effect("the picker: a list that fills in, a click, and a state that follows the wallet", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const source = yield* announcing;
      const { click, useWallets, useConnection } = yield* ethect(source.layer);

      // The first render has no wallet, and neither has the list the stream starts with. Each
      // wallet that announces itself is one more render.
      const wallets = useWallets();
      const connection = useConnection({ status: "disconnected" });
      yield* eventually(() => wallets.renders.length === 2);
      assert.deepStrictEqual(wallets.renders, [[], []]);
      yield* source.announce(wallet.wallet);
      yield* eventually(() => wallets.renders.length === 3);
      assert.deepStrictEqual(
        last(wallets.renders).map(({ id, name }) => [id, name]),
        [["test.wallet", "Test wallet"]],
      );
      // Listing asked the wallet nothing.
      assert.deepStrictEqual(yield* asked(wallet), []);

      // A click on the wallet: one prompt, and the state says how it went.
      const exit = yield* click(Connection.connect(last(wallets.renders)[0]!));
      assert.deepStrictEqual(exit, Exit.succeed(connected([alice], ANVIL)));
      yield* eventually(() => last(connection.renders).status === "connected");
      assert.deepStrictEqual(
        connection.renders.map((state) => state.status),
        ["disconnected", "disconnected", "connecting", "connected"],
      );
      assert.deepStrictEqual(yield* asked(wallet), ["eth_requestAccounts", "eth_chainId"]);

      // The user picks another account, then another chain, in the wallet.
      yield* wallet.setAccounts([bob, alice]);
      yield* eventually(() => connection.renders.length === 5);
      assert.deepStrictEqual(last(connection.renders), connected([bob, alice], ANVIL));
      yield* wallet.setChain(1);
      yield* eventually(() => connection.renders.length === 6);
      assert.deepStrictEqual(last(connection.renders), connected([bob, alice], 1));
      // Neither asked the wallet anything: its events carried the accounts and the chain.
      assert.deepStrictEqual(yield* asked(wallet), ["eth_requestAccounts", "eth_chainId"]);

      // Disconnect: no request, and the wallet is no longer listened to.
      assert.isTrue(Exit.isSuccess(yield* click(Connection.disconnect)));
      yield* eventually(() => last(connection.renders).status === "disconnected");
      assert.deepStrictEqual(yield* asked(wallet), ["eth_requestAccounts", "eth_chainId"]);
      assert.strictEqual(yield* wallet.listenerCount("accountsChanged"), 0);

      // A component that goes stops following: nothing renders it again.
      connection.unmount();
      wallets.unmount();
      const before = connection.renders.length;
      yield* click(Connection.connect(wallet.wallet));
      yield* Effect.sleep("50 millis");
      assert.strictEqual(connection.renders.length, before);
    }),
  );

  it.effect("a reload keeps the connection, with no prompt", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const document = { cookie: "" };
      yield* Effect.acquireRelease(
        Effect.sync(() => Object.assign(globalThis, { document })),
        () => Effect.sync(() => void Reflect.deleteProperty(globalThis, "document")),
      );
      const before = yield* ethect(Wallets.of([wallet.wallet]));
      yield* before.click(Connection.connect(wallet.wallet));
      yield* eventually(() => document.cookie.includes("accounts"));
      yield* before.runtime.disposeEffect;
      const asking = yield* asked(wallet);

      const after = yield* ethect(Wallets.of([wallet.wallet]));
      const connection = after.useConnection({ status: "disconnected" });
      yield* eventually(() => last(connection.renders).status === "connected");
      assert.deepStrictEqual(last(connection.renders), connected([alice], ANVIL));
      assert.deepStrictEqual((yield* asked(wallet)).slice(asking.length), [
        "eth_accounts",
        "eth_chainId",
      ]);
    }),
  );

  it.effect("the user removes the site from the wallet: disconnected", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const { click, useConnection } = yield* ethect(Wallets.of([wallet.wallet]));
      const connection = useConnection({ status: "disconnected" });
      yield* click(Connection.connect(wallet.wallet));
      yield* wallet.setAccounts([]);
      yield* eventually(() => last(connection.renders).status === "disconnected");
      assert.deepStrictEqual(last(connection.renders), { status: "disconnected" });
    }),
  );

  it.effect("connect.tsx: each outcome is a sentence, and a refusal changes nothing", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const refusing = yield* TestWallet.make({ accounts: [alice], approve: () => false });
      const { run, click, useConnection } = yield* ethect(Wallets.of([wallet.wallet]));

      // `onPick`, as the page has it: `show` is the `setState` of a line under the picker.
      const shown: Array<string> = [];
      const onPick = (wallet: Wallets.Wallet, show: (text: string) => void) =>
        run(connect(wallet)).then((exit) => {
          if (Exit.isSuccess(exit)) show(exit.value); // otherwise another click took over
        });

      // A refusal: `SignerRejected` in the Exit of a bare `connect`, a sentence from the page's.
      const exit = yield* click(Connection.connect(refusing.wallet));
      assert.isTrue(Exit.isFailure(exit));
      assert.strictEqual(Exit.isFailure(exit) && Cause.squash(exit.cause), exit.pipe(failure));
      assert.instanceOf(exit.pipe(failure), Signer.Rejected);
      yield* Effect.promise(() => onPick(refusing.wallet, (text) => shown.push(text)));
      assert.deepStrictEqual(shown, ["You refused the connection"]);
      const connection = useConnection({ status: "disconnected" });
      yield* eventually(() => connection.renders.length === 2);
      assert.deepStrictEqual(last(connection.renders), { status: "disconnected" });

      yield* Effect.promise(() => onPick(wallet.wallet, (text) => shown.push(text)));
      assert.strictEqual(shown[1], `Connected as ${alice}`);
      // A refusal by another wallet leaves the connected one as it is.
      yield* Effect.promise(() => onPick(refusing.wallet, (text) => shown.push(text)));
      assert.strictEqual(shown[2], "You refused the connection");
      assert.strictEqual((yield* click(Connection.get)).pipe(value)?.status, "connected");
    }),
  );

  it.effect("a second click takes over: `run` resolves for the first, `runPromise` rejects", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const { runtime, run, click, useConnection } = yield* ethect(Wallets.of([wallet.wallet]));
      const connection = useConnection({ status: "disconnected" });

      // With `run`: the promise of the first click resolves, with an Exit that says so.
      const first = run(Connection.connect(silent));
      yield* eventually(() => last(connection.renders).status === "connecting");
      assert.deepStrictEqual(last(connection.renders), {
        status: "connecting",
        wallet: "silent.wallet",
      });
      const second = yield* click(Connection.connect(wallet.wallet));
      assert.isTrue(Exit.isSuccess(second));
      const taken = yield* Effect.promise(() => first);
      assert.isTrue(Exit.isFailure(taken) && Cause.hasInterruptsOnly(taken.cause));

      // With `runtime.runPromise`: the same first click is a promise that rejects.
      yield* click(Connection.disconnect);
      const rejected = runtime.runPromise(Connection.connect(silent)).then(
        () => "resolved",
        () => "rejected",
      );
      yield* eventually(() => last(connection.renders).status === "connecting");
      yield* click(Connection.connect(wallet.wallet));
      assert.strictEqual(yield* Effect.promise(() => rejected), "rejected");
    }),
  );

  it.effect("a component that mounts late has the list and the state at once", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const { click, useWallets, useConnection } = yield* ethect(Wallets.of([wallet.wallet]));
      yield* click(Connection.connect(wallet.wallet));
      const wallets = useWallets();
      const connection = useConnection({ status: "disconnected" });
      yield* eventually(() => wallets.renders.length === 2 && connection.renders.length === 2);
      assert.strictEqual(last(wallets.renders)[0]?.id, "test.wallet");
      assert.strictEqual(last(connection.renders).status, "connected");
    }),
  );

  it.effect("what signs goes to the connected wallet, with no wallet named in the code", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const { click } = yield* ethect(Wallets.of([wallet.wallet]));
      const pay = Tx.send({ to: bob, value: 1n });

      // Before any click: nothing can sign, and it says so as a value.
      const early = (yield* click(pay)).pipe(failure);
      assert.instanceOf(early, Signer.Error);
      assert.strictEqual(early.reason, "Disconnected");

      yield* click(Connection.connect(wallet.wallet));
      const receipt = (yield* click(pay)).pipe(value);
      assert.deepStrictEqual([receipt?.status, receipt?.from], ["success", alice]);
      assert.include(yield* asked(wallet), "eth_sendTransaction");
    }),
  );

  it.effect("the same without React: two streams and one effect", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const lists: Array<ReadonlyArray<string>> = [];
      const states: Array<string> = [];
      const show = (wallets: ReadonlyArray<Wallets.Wallet>) => lists.push(wallets.map((w) => w.id));
      const render = (state: Connection.State) => states.push(state.status);

      // The list, again each time a wallet announces itself.
      const watchWallets = Wallets.changes.pipe(
        Stream.runForEach((wallets) => Effect.sync(() => show(wallets))),
      );
      // The state, again each time the user changes account, chain or wallet.
      const watchConnection = Connection.changes.pipe(
        Stream.runForEach((next) => Effect.sync(() => render(next))),
      );

      yield* Effect.gen(function* () {
        yield* Effect.forkScoped(watchWallets);
        yield* Effect.forkScoped(watchConnection);
        yield* eventually(() => lists.length === 1 && states.length === 1);
        // A click on a wallet.
        yield* Connection.connect(wallet.wallet);
        yield* eventually(() => states.length === 3);
        assert.deepStrictEqual(lists, [["test.wallet"]]);
        assert.deepStrictEqual(states, ["disconnected", "connecting", "connected"]);
      }).pipe(
        Effect.provide(Connection.layer().pipe(Layer.provideMerge(Wallets.of([wallet.wallet])))),
      );
    }),
  );
});

/** What an Exit failed with, when it failed with one error. */
const failure = <A, E>(exit: Exit.Exit<A, E>): E | undefined =>
  Exit.isFailure(exit) ? (Cause.squash(exit.cause) as E) : undefined;

/** What an Exit succeeded with. */
const value = <A, E>(exit: Exit.Exit<A, E>): A | undefined =>
  Exit.isSuccess(exit) ? exit.value : undefined;
