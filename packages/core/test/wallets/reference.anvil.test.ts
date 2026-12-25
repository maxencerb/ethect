import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Stream, SubscriptionRef } from "effect";
import {
  type Address,
  Chain,
  Connection,
  type Eip1193,
  Hex,
  Signer,
  Transport,
  Tx,
  Wallets,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import * as Mined from "../harness/chain.ts";
import { alice, node } from "../signer/wallet/scripted.ts";
import { turn } from "./app.ts";

// The examples of `reference/wallets`, `reference/connection/*` and `reference/signer/connected`,
// run as the pages have them. Only the wallets and the node differ: here the wallet is a
// `TestWallet` over the node of the harness, and the page has no browser.

const ANVIL = 31337;

/** The layers of the pages, with the wallets of a test in place of those of the browser. */
const App = (wallets: Layer.Layer<Wallets.Wallets>, cookies?: string | null) =>
  Signer.connected().pipe(
    Layer.provideMerge(Connection.layer({ initial: Connection.fromCookie(cookies) })),
    Layer.provideMerge(wallets),
  );

// --- reference/wallets -------------------------------------------------------------

const picker = (show: (wallets: ReadonlyArray<Wallets.Wallet>) => void) =>
  Wallets.changes.pipe(Stream.runForEach((wallets) => Effect.sync(() => show(wallets))));

const sdkWallet = (loadSdk: () => Promise<{ readonly provider: Eip1193.Provider }>) => {
  const ledger: Wallets.Wallet = {
    id: "com.ledger",
    name: "Ledger",
    // Run by `Connection.connect`. What it fails with is what `connect` fails with.
    provider: Effect.tryPromise({
      try: () => loadSdk().then((sdk) => sdk.provider),
      catch: () =>
        new Signer.Error({ reason: { _tag: "Unknown" }, message: "The Ledger SDK did not load" }),
    }),
  };
  return ledger;
};

const paired = Effect.gen(function* () {
  const found = yield* SubscriptionRef.make<ReadonlyArray<Wallets.Wallet>>([]);
  return {
    found,
    Paired: Layer.succeed(Wallets.Wallets)({
      get: SubscriptionRef.get(found),
      changes: SubscriptionRef.changes(found), // the list now, then each new one
    }),
  };
});

// --- reference/connection ------------------------------------------------------------

const program = Effect.gen(function* () {
  const [wallet] = yield* Wallets.get;
  if (wallet === undefined) return yield* Connection.get; // no wallet is installed
  return yield* Connection.connect(wallet); // the wallet prompts
  // { _tag: "Connected", wallet: "io.metamask", accounts: ["0x…"], chainId: 1 }
}).pipe(
  // the user closed the prompt: the state is as it was
  Effect.catchTag("SignerRejected", () => Connection.get),
);

const onPick = (wallet: Wallets.Wallet) =>
  Effect.gen(function* () {
    const state = yield* Connection.connect(wallet);
    // { _tag: "Connected", wallet: "io.metamask", accounts: ["0x…"], chainId: 1 }
    return `Connected as ${state.accounts[0]}`;
  }).pipe(
    // the user closed the prompt: the state is as it was
    Effect.catchTag("SignerRejected", () => Effect.succeed("You refused the connection")),
    // anything else: every failure has a message
    Effect.catchTag("SignerError", (error) => Effect.succeed(error.message)),
  );

const onLoad = Effect.gen(function* () {
  const before = yield* Connection.get; // { _tag: "Reconnecting", wallet: "io.metamask", … }
  const after = yield* Connection.reconnect; // "Connected", or "Disconnected" if the wallet is gone
  return { before, after };
});

const onDisconnect = Connection.disconnect.pipe(
  Effect.andThen(Connection.get), // { _tag: "Disconnected" }
);

const label = (state: Connection.State): string => {
  switch (state._tag) {
    case "Disconnected":
      return "Connect a wallet";
    case "Connecting":
      return `Confirm in ${state.wallet}`; // its prompt is open
    case "Reconnecting":
      return state.accounts[0] ?? "Connect a wallet"; // what storage held, not confirmed yet
    case "Connected":
      return state.accounts[0]; // the account the wallet shows as active
  }
};

const header = (render: (text: string) => void) =>
  Connection.changes.pipe(Stream.runForEach((state) => Effect.sync(() => render(label(state)))));

/**
 * `document`, as far as the pages use it: a browser keeps the name and the value of what is
 * written to `cookie`, drops the attributes, and gives every cookie back as one text.
 */
const document = (() => {
  const jar = new Map<string, string>([["theme", "dark"]]);
  return {
    get cookie() {
      return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    },
    set cookie(written: string) {
      const [pair = ""] = written.split("; ");
      jar.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1));
    },
  };
})();

const persist = Connection.changes.pipe(
  Stream.runForEach((state) =>
    Effect.sync(() => {
      document.cookie = Connection.toCookie(state);
    }),
  ),
);

const base = Chain.make({
  id: 8453,
  name: "Base",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://mainnet.base.org"] },
  explorers: [{ name: "Basescan", url: "https://basescan.org" }],
});

const toBase = Effect.gen(function* () {
  yield* Connection.switchChain(8453);
  return yield* Connection.get;
  // { _tag: "Connected", wallet: "io.metamask", accounts: ["0x…"], chainId: 8453 }
}).pipe(
  Effect.catchTag("SignerRejected", () => Connection.get), // the user refused: the state is as it was
);

// --- reference/signer/connected --------------------------------------------------------

const pay = (wallet: Wallets.Wallet, to: Address.Address, value: bigint) =>
  Effect.gen(function* () {
    yield* Connection.connect(wallet); // the wallet prompts
    const signer = yield* Signer.Sender;
    return yield* signer.submit({
      calls: [{ to, data: "0x", value }],
      atomic: false,
      from: yield* Signer.address, // the active account of the connection
      chainId: yield* Transport.chainId, // the chain of your node
    });
    // { _tag: "Transactions", hashes: [hash], from, chainId }
  }).pipe(Effect.catchTag("SignerRejected", () => Effect.succeed("refused" as const)));

// --- reference/connection/page ----------------------------------------------------------

/** A click on the first wallet, then a payment. */
const onPay = Effect.fnUntraced(function* (to: Address.Address) {
  const [wallet] = yield* Wallets.get;
  if (wallet !== undefined) yield* Connection.connect(wallet);
  return yield* Tx.send({ to, value: 1n });
});

// Signed by the active account of the connected wallet, whichever wallet it is.
const signIn = Signer.signMessage("Sign in to Example").pipe(
  Effect.catchTag("SignerRejected", () => Effect.succeed(undefined)), // the user said no
  // no wallet is connected: show the picker
  Effect.catchIf(
    (error) => error.reason._tag === "Disconnected",
    () => Effect.succeed(undefined),
  ),
);

// The first three ask a node nothing: the wallet alone answers.
describe("reference: Wallets, Connection", () => {
  it.effect("a picker fills in, and a click connects", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice], chains: [1] });
      const { found, Paired } = yield* paired;
      const ledger = sdkWallet(() => Promise.reject(new Error("offline")));
      yield* Effect.gen(function* () {
        const shown: Array<ReadonlyArray<string>> = [];
        yield* Effect.forkScoped(picker((wallets) => shown.push(wallets.map(({ name }) => name))));
        yield* turn;
        yield* SubscriptionRef.set(found, [wallet.wallet]);
        yield* turn;
        assert.deepStrictEqual(shown, [["Ledger"], ["Test wallet", "Ledger"]]);
        // the first wallet of the list: the one of the test
        const state = yield* program;
        assert.deepStrictEqual(state, {
          _tag: "Connected",
          wallet: "test.wallet",
          accounts: [alice],
          chainId: 1,
        });
        assert.strictEqual(yield* onPick(wallet.wallet), `Connected as ${alice}`);
        // a wallet whose SDK does not load: its failure is the one of `connect`
        assert.strictEqual(yield* onPick(ledger), "The Ledger SDK did not load");
        assert.deepStrictEqual(yield* onDisconnect, {
          _tag: "Disconnected",
          left: "test.wallet",
        });
      }).pipe(Effect.provide(App(Wallets.all([Paired, Wallets.of([ledger])]))));
    }).pipe(node()),
  );

  it.effect("a refusal is a sentence, and the state is as it was", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        chains: [1],
        permitted: false,
        approve: () => Effect.succeed(false),
      });
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* onPick(wallet.wallet), "You refused the connection");
        assert.deepStrictEqual(yield* program, { _tag: "Disconnected" });
        // and nothing is signed: no wallet is connected
        assert.isUndefined(yield* signIn);
      }).pipe(Effect.provide(App(Wallets.of([wallet.wallet]))));
    }).pipe(node()),
  );

  it.effect("a button brings the wallet to a chain, offered when it is not known", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice], chains: [1] });
      yield* Effect.gen(function* () {
        yield* onPick(wallet.wallet);
        // only an id, for a chain the wallet does not know
        const error = yield* Effect.flip(toBase);
        assert.strictEqual(error.reason._tag, "UnknownChain");
        yield* Connection.switchChain(base);
        const state = yield* toBase;
        assert.strictEqual(state._tag === "Connected" && state.chainId, 8453);
      }).pipe(Effect.provide(App(Wallets.of([wallet.wallet]))));
    }).pipe(node()),
  );
});

const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

anvil("reference: Wallets, Connection, Signer.connected", (it) => {
  it.effect("the cookie follows the state, and the next visit starts from it", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const wallets = Wallets.of([wallet.wallet]);
      yield* Effect.gen(function* () {
        const labels: Array<string> = [];
        yield* Effect.forkScoped(persist);
        yield* Effect.forkScoped(header((text) => labels.push(text)));
        yield* turn;
        assert.strictEqual(document.cookie, "theme=dark; connection=%7B%22v%22%3A1%7D");
        yield* onPick(wallet.wallet);
        yield* wallet.setAccounts([bob, alice]);
        yield* turn;
        assert.deepStrictEqual(labels, ["Connect a wallet", "Confirm in test.wallet", alice, bob]);
        assert.deepStrictEqual(Connection.fromCookie(document.cookie), {
          _tag: "Reconnecting",
          wallet: "test.wallet",
          accounts: [bob, alice],
          chainId: ANVIL,
        });
      }).pipe(Effect.provide(App(wallets)));

      // the next visit, on the server: the account of the cookie, a read, and no signature.
      // The `Cookie` header of the request is the text the browser kept.
      const stored = document.cookie;
      yield* Effect.gen(function* () {
        assert.strictEqual(label(yield* Connection.get), bob);
        assert.strictEqual(yield* Signer.address, bob);
        assert.isAbove(Number(yield* Eth.getBalance(bob, "latest")), 0);
        assert.isUndefined(yield* signIn);
      }).pipe(Effect.provide(App(Wallets.of([]), stored)));

      // and in the browser, on load: the wallet confirms, with what it has now
      yield* wallet.setAccounts([alice]);
      yield* Effect.gen(function* () {
        const { before, after } = yield* onLoad;
        assert.strictEqual(before._tag, "Reconnecting");
        assert.strictEqual(label(before), bob);
        assert.strictEqual(label(after), alice);
        assert.strictEqual(Hex.size((yield* signIn)!), 65);
      }).pipe(Effect.provide(App(wallets, stored)));
    }),
  );

  it.effect("a payment goes to the wallet the user picked", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const refusing = yield* TestWallet.make({
        accounts: [bob],
        approve: ({ method }) => Effect.succeed(method !== "eth_sendTransaction"),
      });
      yield* Effect.gen(function* () {
        const pending = yield* pay(wallet.wallet, bob, 1n);
        assert.isTrue(pending !== "refused" && pending._tag === "Transactions");
        const [hash] =
          pending !== "refused" && pending._tag === "Transactions" ? pending.hashes : [];
        assert.strictEqual((yield* Mined.mined(hash!)).from, alice);
        // another wallet, whose user says no to the payment
        const sending = yield* Effect.forkChild(pay(refusing.wallet, alice, 1n));
        assert.strictEqual(yield* Fiber.join(sending), "refused");
        assert.strictEqual(yield* Signer.address, bob);
      }).pipe(Effect.provide(App(Wallets.of([wallet.wallet]))));
    }),
  );

  it.effect("the code of a page runs over `Connection.page`, with the wallet of a test", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const Page = Connection.page({ wallets: Wallets.of([wallet.wallet]), remember: false });
      const receipt = yield* onPay(bob).pipe(Effect.provide(Page));
      assert.strictEqual(receipt.from, alice);
    }),
  );
});
