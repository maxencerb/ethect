import { assert } from "@effect/vitest";
import { type Duration, Effect, Fiber, Layer } from "effect";
import { hashMessage, recoverAddress } from "viem";
import {
  type Address,
  Connection,
  Hex,
  Signer,
  SignOnly,
  type Transport,
  Wallets,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { accounts } from "../crypto/keys.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { announcing, listed, turn } from "../wallets/app.ts";
import { wallet as scripted, tagged } from "./wallet/scripted.ts";

const ANVIL = 31337;

const [alice, bob, carol] = accounts.map((account) => account.address) as [
  Address.Address,
  Address.Address,
  Address.Address,
];

/** The layers of an app, over the node of the test. */
const app = (
  wallets: Layer.Layer<Wallets.Wallets>,
  options?: {
    readonly initial?: Connection.State;
    readonly onWrongChain?: "switch" | "fail";
    readonly reconnectTimeout?: Duration.Input;
  },
) =>
  Effect.provide(
    Signer.connected(options).pipe(
      Layer.provideMerge(Connection.layer(options)),
      Layer.provideMerge(wallets),
    ),
  );

/** Sends 1 wei from the active account, through whichever signer is provided. */
const pay = (to: Address.Address, chainId = ANVIL) =>
  Effect.gen(function* () {
    const signer = yield* Signer.Sender;
    const from = yield* Signer.address;
    const pending = yield* signer.submit({
      calls: [{ to, data: "0x", value: 1n }],
      atomic: false,
      from,
      chainId,
    });
    return pending._tag === "Transactions" ? pending.hashes[0]! : undefined!;
  });

/** How many times the wallet was asked for a method. */
const count = (wallet: TestWallet.TestWallet, method: string) =>
  Effect.map(
    wallet.requests,
    (requests) => requests.filter((request) => request.method === method).length,
  );

/**
 * The listeners a wallet has: those of the connection, and those of its signer. The signer
 * listens to `accountsChanged` and `message`, and not to `chainChanged`.
 */
const listening = (wallet: TestWallet.TestWallet) =>
  Effect.forEach(["accountsChanged", "chainChanged", "disconnect", "message"], (event) =>
    wallet.listenerCount(event),
  );

anvil("Signer.connected", (it) => {
  it.effect("sends through the connected wallet, and through another once that one is", () =>
    Effect.gen(function* () {
      const first = yield* TestWallet.make({ accounts: [alice] });
      const second = yield* TestWallet.make({ accounts: [bob] });
      yield* Effect.gen(function* () {
        yield* Connection.connect(first.wallet);
        assert.deepStrictEqual(yield* Signer.accounts, [alice]);
        const sent = yield* Chain.mined(yield* pay(carol));
        assert.strictEqual(sent.from, alice);
        assert.strictEqual(yield* count(first, "eth_sendTransaction"), 1);
        // the connection listens to the wallet, and so does the signer built for it
        assert.deepStrictEqual(yield* listening(first), [2, 1, 1, 0]);

        yield* Connection.connect({ ...second.wallet, id: "other.wallet" });
        assert.deepStrictEqual(yield* Signer.accounts, [bob]);
        const next = yield* Chain.mined(yield* pay(carol));
        assert.strictEqual(next.from, bob);
        assert.strictEqual(yield* count(second, "eth_sendTransaction"), 1);
        // nothing of the first wallet is left: it was asked once, and is listened to no more
        assert.strictEqual(yield* count(first, "eth_sendTransaction"), 1);
        assert.deepStrictEqual(yield* listening(first), [0, 0, 0, 0]);
        assert.deepStrictEqual(yield* listening(second), [2, 1, 1, 0]);
      }).pipe(app(Wallets.of([first.wallet])));
    }),
  );

  it.effect("builds the signer of a wallet once, however much is signed", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      yield* Effect.gen(function* () {
        yield* Connection.connect(wallet.wallet);
        const signer = yield* Signer.Sender;
        // asked together, before any signer exists
        const [first, second] = yield* Effect.all(
          [signer.capabilities(alice, ANVIL), signer.capabilities(alice, ANVIL)],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(first.atomic, "supported");
        assert.deepStrictEqual(second, first);
        const asked = yield* count(wallet, "wallet_getCapabilities");
        yield* Chain.mined(yield* pay(bob));
        // the functions an app calls go the same way
        assert.deepStrictEqual(yield* Signer.capabilities(), first);
        const signature = yield* Signer.signMessage("hello");
        const signedBy = yield* Effect.promise(() =>
          recoverAddress({ hash: hashMessage("hello"), signature }),
        );
        assert.strictEqual(signedBy.toLowerCase(), alice);
        assert.deepStrictEqual(yield* listening(wallet), [2, 1, 1, 0]);
        // one signer: what it was told of the wallet's capabilities is kept
        yield* signer.capabilities(alice, ANVIL);
        assert.strictEqual(yield* count(wallet, "wallet_getCapabilities"), asked);
      }).pipe(app(Wallets.of([wallet.wallet])));
    }),
  );

  it.effect("stops listening to the wallet when the app disconnects", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      yield* Effect.gen(function* () {
        yield* Connection.connect(wallet.wallet);
        yield* pay(bob);
        yield* Connection.disconnect;
        assert.deepStrictEqual(yield* listening(wallet), [0, 0, 0, 0]);
        assert.strictEqual(tagged(yield* Effect.flip(Signer.accounts)), "SignerError Disconnected");
        assert.strictEqual(tagged(yield* Effect.flip(pay(bob))), "SignerError Disconnected");
        // connected again, it is a signer built anew
        yield* Connection.connect(wallet.wallet);
        yield* Chain.mined(yield* pay(bob));
        assert.deepStrictEqual(yield* listening(wallet), [2, 1, 1, 0]);
      }).pipe(app(Wallets.of([wallet.wallet])));
    }),
  );

  it.effect("follows the account the user changes to", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice, bob] });
      yield* Effect.gen(function* () {
        yield* Connection.connect(wallet.wallet);
        assert.strictEqual(yield* Signer.address, alice);
        yield* wallet.setAccounts([bob, alice]);
        assert.strictEqual(yield* Signer.address, bob);
        assert.strictEqual((yield* Chain.mined(yield* pay(carol))).from, bob);
      }).pipe(app(Wallets.of([wallet.wallet])));
    }),
  );

  it.effect("asks a wallet on another chain to switch, and the state follows", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice], chains: [1, ANVIL] });
      yield* Effect.gen(function* () {
        const state = yield* Connection.connect(wallet.wallet);
        // the chain of the wallet, which is not the one of the program
        assert.strictEqual(state.chainId, 1);
        yield* Chain.mined(yield* pay(bob));
        assert.strictEqual(yield* count(wallet, "wallet_switchEthereumChain"), 1);
        assert.deepStrictEqual(yield* Connection.get, { ...state, chainId: ANVIL });
      }).pipe(app(Wallets.of([wallet.wallet])));
    }),
  );

  it.effect("fails with ChainMismatch under `fail`, and leaves the wallet where it is", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice], chains: [1, ANVIL] });
      yield* Effect.gen(function* () {
        const state = yield* Connection.connect(wallet.wallet);
        assert.strictEqual(tagged(yield* Effect.flip(pay(bob))), "SignerError ChainMismatch");
        assert.strictEqual(yield* count(wallet, "wallet_switchEthereumChain"), 0);
        assert.deepStrictEqual(yield* Connection.get, state);
        // the app asks for the switch itself, and then it goes through
        yield* Connection.switchChain(ANVIL);
        yield* Chain.mined(yield* pay(bob));
      }).pipe(app(Wallets.of([wallet.wallet]), { onWrongChain: "fail" }));
    }),
  );

  it.effect("signs nothing while another wallet is being asked", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      // a wallet that opens its prompt, and whose user does not answer
      const silent = listed("silent.wallet", scripted({ eth_requestAccounts: () => Effect.never }));
      yield* Effect.gen(function* () {
        yield* Connection.connect(wallet.wallet);
        const connecting = yield* Effect.forkChild(Connection.connect(silent));
        yield* turn;
        // `Connecting` is not connected: the app shows a prompt, and no account
        assert.strictEqual(tagged(yield* Effect.flip(Signer.accounts)), "SignerError Disconnected");
        const signer = yield* Signer.Signer;
        const error = yield* Effect.flip(signer.signMessage(alice, "0x01"));
        assert.strictEqual(tagged(error), "SignerError Disconnected");
        // given up, the wallet before is the connected one again, with the signer it had
        yield* Fiber.interrupt(connecting);
        assert.deepStrictEqual(yield* Signer.accounts, [alice]);
        yield* Chain.mined(yield* pay(bob));
        assert.deepStrictEqual(yield* listening(wallet), [2, 1, 1, 0]);
      }).pipe(app(Wallets.of([wallet.wallet])));
    }),
  );

  it.effect("fails with Disconnected, at once, when no wallet is connected", () =>
    Effect.gen(function* () {
      const signer = yield* Signer.Signer;
      const sender = yield* Signer.Sender;
      const call = { to: bob, data: "0x" as Hex.Hex, value: 1n };
      const typed = { domain: {}, types: {}, primaryType: "EIP712Domain", message: {} };
      const asking: ReadonlyArray<
        Effect.Effect<
          unknown,
          { readonly _tag: string; readonly message: string },
          Transport.Transport
        >
      > = [
        sender.capabilities(alice, ANVIL),
        sender.submit({ calls: [call], atomic: false, from: alice, chainId: ANVIL }),
        sender.status({
          _tag: "Handle",
          kind: "eip5792",
          id: "0x01",
          from: alice,
          chainId: ANVIL,
        }),
        signer.signMessage(alice, "0x01"),
        signer.signTypedData(alice, typed),
        sender.signTransaction(alice, call, {}),
      ];
      for (const error of yield* Effect.forEach(asking, Effect.flip)) {
        assert.strictEqual(tagged(error), "SignerError Disconnected");
        assert.strictEqual(error.message, "No wallet is connected");
      }
      // and so do its accounts: what signs with the first one says that no wallet is connected
      const accounts = yield* Effect.flip(Signer.accounts);
      assert.strictEqual(tagged(accounts), "SignerError Disconnected");
      assert.strictEqual(accounts.message, "No wallet is connected");
      assert.strictEqual(tagged(yield* Effect.flip(Signer.address)), "SignerError Disconnected");
      const unsigned = yield* Effect.flip(Signer.signMessage("hello"));
      assert.strictEqual(tagged(unsigned), "SignerError Disconnected");
      const named = yield* Effect.flip(Signer.signMessage("hello", { from: alice }));
      assert.strictEqual(tagged(named), "SignerError Disconnected");
    }).pipe(app(Wallets.of([]))),
  );

  it.effect("on a server: the account of the cookie, reads that work, no signature", () =>
    Effect.gen(function* () {
      const cookie = Connection.toJson({
        _tag: "Connected",
        wallet: "io.metamask",
        accounts: [alice, bob],
        chainId: 8453,
      });
      // the layers of a server, and the layers of a browser built where there is no window
      for (const wallets of [Wallets.of([]), Wallets.browser]) {
        yield* Effect.gen(function* () {
          assert.strictEqual(yield* Signer.address, alice);
          assert.deepStrictEqual(yield* Signer.accounts, [alice, bob]);
          assert.isAbove(Number(yield* Eth.getBalance(alice, "latest")), 0);
          const error = yield* Effect.flip(pay(bob));
          assert.strictEqual(tagged(error), "SignerError Disconnected");
          assert.include(error.message, "the connection to io.metamask is not confirmed");
          assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 0);
        }).pipe(app(wallets, { initial: Connection.fromJson(cookie) }));
      }
    }),
  );

  it.effect("makes a send issued while reconnect runs wait for it", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const source = yield* announcing;
      const stored = Connection.fromJson(
        Connection.toJson({
          _tag: "Connected",
          wallet: wallet.wallet.id,
          accounts: [alice],
          chainId: ANVIL,
        }),
      );
      yield* Effect.gen(function* () {
        const reconnecting = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        const sending = yield* Effect.forkChild(pay(bob));
        yield* turn;
        // it waits: the wallet is not there yet, and it has been asked nothing
        assert.isUndefined(sending.pollUnsafe());
        assert.deepStrictEqual(yield* wallet.requests, []);
        yield* source.announce(wallet.wallet);
        assert.strictEqual((yield* Fiber.join(reconnecting))._tag, "Connected");
        assert.strictEqual((yield* Chain.mined(yield* Fiber.join(sending))).from, alice);
      }).pipe(app(source.layer, { initial: stored, reconnectTimeout: "1 hour" }));
    }),
  );

  it.effect("does not let a send wait without end for a wallet that never answers", () =>
    Effect.gen(function* () {
      // the wallet is there, and its accounts never come
      const silent = listed("silent.wallet", scripted({ eth_accounts: () => Effect.never }));
      const stored: Connection.State = {
        _tag: "Reconnecting",
        wallet: "silent.wallet",
        accounts: [alice],
        chainId: ANVIL,
      };
      yield* Effect.gen(function* () {
        const reconnecting = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        const error = yield* Effect.flip(pay(bob));
        assert.strictEqual(tagged(error), "SignerError Disconnected");
        assert.strictEqual((yield* Fiber.join(reconnecting))._tag, "Disconnected");
      }).pipe(app(Wallets.of([silent]), { initial: stored, reconnectTimeout: "50 millis" }));
    }),
  );

  it.effect("fails a send that waited for a reconnection that ended disconnected", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [] });
      const source = yield* announcing;
      const stored: Connection.State = {
        _tag: "Reconnecting",
        wallet: wallet.wallet.id,
        accounts: [alice],
        chainId: ANVIL,
      };
      yield* Effect.gen(function* () {
        const reconnecting = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        const sending = yield* Effect.forkChild(Effect.flip(pay(bob)));
        yield* turn;
        assert.isUndefined(sending.pollUnsafe());
        // the wallet is there, and the user has removed its accounts since
        yield* source.announce(wallet.wallet);
        assert.strictEqual((yield* Fiber.join(reconnecting))._tag, "Disconnected");
        const error = yield* Fiber.join(sending);
        assert.strictEqual(tagged(error), "SignerError Disconnected");
        assert.strictEqual(error.message, "No wallet is connected");
        assert.strictEqual(yield* count(wallet, "eth_sendTransaction"), 0);
      }).pipe(app(source.layer, { initial: stored, reconnectTimeout: "1 hour" }));
    }),
  );
});

/** The layers of an app that only signs, over the node of the test. */
const signingApp = (wallets: Layer.Layer<Wallets.Wallets>) =>
  Effect.provide(
    SignOnly.connected().pipe(Layer.provideMerge(Connection.layer()), Layer.provideMerge(wallets)),
  );

anvil("SignOnly.connected", (it) => {
  it.effect("signs with the connected wallet, and with another once that one is", () =>
    Effect.gen(function* () {
      const first = yield* TestWallet.make({ accounts: [alice] });
      const second = yield* TestWallet.make({ accounts: [bob] });
      const signedBy = (signature: Hex.Hex) =>
        Effect.map(
          Effect.promise(() => recoverAddress({ hash: hashMessage("hello"), signature })),
          (address) => address.toLowerCase(),
        );
      yield* Effect.gen(function* () {
        yield* Connection.connect(first.wallet);
        assert.deepStrictEqual(yield* Signer.accounts, [alice]);
        assert.strictEqual(yield* signedBy(yield* Signer.signMessage("hello")), alice);
        // the connection listens to the wallet; the signer adds nothing for capabilities
        assert.deepStrictEqual(yield* listening(first), [1, 1, 1, 0]);
        assert.strictEqual(yield* count(first, "wallet_getCapabilities"), 0);

        yield* Connection.connect({ ...second.wallet, id: "other.wallet" });
        assert.deepStrictEqual(yield* Signer.accounts, [bob]);
        assert.strictEqual(yield* signedBy(yield* Signer.signMessage("hello")), bob);
        assert.deepStrictEqual(yield* listening(first), [0, 0, 0, 0]);
      }).pipe(signingApp(Wallets.of([first.wallet])));
    }),
  );

  it.effect("fails with Disconnected when no wallet is connected", () =>
    Effect.gen(function* () {
      const accounts = yield* Effect.flip(Signer.accounts);
      assert.strictEqual(tagged(accounts), "SignerError Disconnected");
      const signer = yield* Signer.Signer;
      const message = yield* Effect.flip(signer.signMessage(alice, "0x01"));
      assert.strictEqual(tagged(message), "SignerError Disconnected");
      assert.strictEqual(message.message, "No wallet is connected");
    }).pipe(signingApp(Wallets.of([]))),
  );
});
