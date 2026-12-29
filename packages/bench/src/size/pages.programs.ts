/**
 * The programs behind the sizes on the pages of the documentation. Each export is a program:
 * `pages.ts` bundles it alone, so nothing runs or is built outside of a function here. Those
 * that the suite has in `programs/` are read from there.
 */
import { Effect, Layer, ManagedRuntime, Redacted, Schema, Stream } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { UiSchema } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
import {
  Address,
  Call,
  Connection,
  Erc20,
  type Hex,
  Signature,
  Signer,
  SignOnly,
  Transport,
  Tx,
  Wallets,
} from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { CoinbaseWallet } from "@ethect/core/coinbase";
import { Ens } from "@ethect/core/ens";
import { Bundler, Paymaster, SmartAccount } from "@ethect/core/erc4337";
import { Mnemonic } from "@ethect/core/mnemonic";
import { english } from "@ethect/core/mnemonic/english";
import { Eth } from "@ethect/core/rpc";
import { Safe, SafeApp, SafeQueue } from "@ethect/core/safe";
import { Siwe } from "@ethect/core/siwe";
import { WalletButton, WalletUi } from "@ethect/ui";
import { WalletConnect } from "@ethect/walletconnect";
import { popular } from "@ethect/walletconnect/apps";
import { Wallet } from "@ethect/walletconnect/wallet";
import { ACCOUNT, APP, GAS, KEY, MESSAGE, SAFE, TO, TOKENS, URL, WSS } from "./constants.ts";

// One `eth_getBalance` over HTTP, with something around the transport.

const balance = (layer: Layer.Layer<Transport.Transport, unknown, never>) =>
  Eth.getBalance(Address.makeUnsafe(ACCOUNT), "latest").pipe(
    Effect.provide(layer),
    Effect.runPromise,
  );

const wrap = () => Transport.wrap({ request: (request, next) => next(request) });
const wrapSubscriptions = () =>
  Transport.wrapSubscriptions({ subscribe: (params, next) => next(params) });

const http = () => mainnet.pipe(Transport.http(URL));

export const httpAlone = () =>
  balance(Transport.bare(http()).pipe(Layer.provide(FetchHttpClient.layer)));
export const httpWrap = () =>
  balance(Transport.bare(http().pipe(wrap())).pipe(Layer.provide(FetchHttpClient.layer)));
export const httpMeasured = () =>
  balance(
    Transport.bare(http().pipe(Transport.measured)).pipe(Layer.provide(FetchHttpClient.layer)),
  );
export const httpWrapSubscriptions = () =>
  balance(
    Transport.bare(http().pipe(wrapSubscriptions())).pipe(Layer.provide(FetchHttpClient.layer)),
  );
export const httpMeasuredSubscriptions = () =>
  balance(
    Transport.bare(http().pipe(Transport.measuredSubscriptions)).pipe(
      Layer.provide(FetchHttpClient.layer),
    ),
  );

// The same request, to the second URL when the first fails.

const two = () =>
  mainnet.pipe(Transport.fallback([Transport.http(URL), Transport.http(`${URL}/2`)]));

export const fallbackAlone = () =>
  balance(Transport.bare(two()).pipe(Layer.provide(FetchHttpClient.layer)));
export const fallbackWrap = () =>
  balance(Transport.bare(two().pipe(wrap())).pipe(Layer.provide(FetchHttpClient.layer)));
export const fallbackMeasured = () =>
  balance(
    Transport.bare(two().pipe(Transport.measured)).pipe(Layer.provide(FetchHttpClient.layer)),
  );
export const fallbackWrapSubscriptions = () =>
  balance(
    Transport.bare(two().pipe(wrapSubscriptions())).pipe(Layer.provide(FetchHttpClient.layer)),
  );
export const fallbackMeasuredSubscriptions = () =>
  balance(
    Transport.bare(two().pipe(Transport.measuredSubscriptions)).pipe(
      Layer.provide(FetchHttpClient.layer),
    ),
  );

// The same request over a WebSocket.

const ws = () => mainnet.pipe(Transport.webSocket(WSS));

export const socketAlone = () =>
  balance(Transport.bare(ws()).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal)));
export const socketWrapSubscriptions = () =>
  balance(
    Transport.bare(ws().pipe(wrapSubscriptions())).pipe(
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
    ),
  );
export const socketMeasuredSubscriptions = () =>
  balance(
    Transport.bare(ws().pipe(Transport.measuredSubscriptions)).pipe(
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
    ),
  );

// One message signed with a key that could send.

const node = () => Transport.layer(http()).pipe(Layer.provide(FetchHttpClient.layer));
const signed = (signer: Layer.Layer<Signer.Signer, unknown, never>) =>
  Signer.signMessage(MESSAGE).pipe(Effect.provide(signer), Effect.runPromise);

export const signerPrivateKey = () => signed(Signer.privateKey(Redacted.make(KEY)));

// A transfer, signed with a key, then with a seed phrase, then with a word list named as well.

const sent = (signer: Layer.Layer<Signer.Signer | Signer.Sender, unknown, never>) =>
  Tx.send({ to: Address.makeUnsafe(TO), value: 1n }).pipe(
    Effect.provide(Layer.merge(signer, node())),
    Effect.runPromise,
  );
const phrase = (words: Mnemonic.Wordlist) =>
  Layer.unwrap(
    Effect.map(Mnemonic.make(Redacted.make(MESSAGE), words), (it) => Mnemonic.signer(it)),
  );

export const sendPrivateKey = () => sent(Signer.privateKey(Redacted.make(KEY)));
export const sendMnemonic = (words: Mnemonic.Wordlist) => sent(phrase(words));
export const sendMnemonicEnglish = () => sent(phrase(english));

// A page with a wallet: it connects one, signs a message with it, signs in with it.

const options = { domain: "app.example.com", uri: URL, chainId: 1, nonce: "0123456789abcdef" };
const connections = () => Connection.layer().pipe(Layer.provideMerge(Wallets.browser));
const connected = () => SignOnly.connected().pipe(Layer.provideMerge(connections()));

export const pageConnects = (wallet: Wallets.Wallet) =>
  Connection.connect(wallet).pipe(Effect.provide(connections()), Effect.runPromise);
export const pageConnectsBySiwe = (wallet: Wallets.Wallet) =>
  Siwe.connect(wallet, options).pipe(Effect.provide(connections()), Effect.runPromise);
export const pageSigns = (wallet: Wallets.Wallet) =>
  Connection.connect(wallet).pipe(
    Effect.andThen(Signer.signMessage(MESSAGE)),
    Effect.provide(connected()),
    Effect.runPromise,
  );
export const pageSignsAndSignsIn = (wallet: Wallets.Wallet) =>
  Connection.connect(wallet).pipe(
    Effect.andThen(Signer.signMessage(MESSAGE)),
    Effect.andThen(Siwe.signIn(options)),
    Effect.provide(connected()),
    Effect.runPromise,
  );
export const pageSignsAndConnectsBySiwe = (wallet: Wallets.Wallet) =>
  Siwe.connect(wallet, options).pipe(
    Effect.andThen(Signer.signMessage(MESSAGE)),
    Effect.provide(connected()),
    Effect.runPromise,
  );

// A server that verifies a message, then one that also verifies a sign-in.

const verified = (signature: Hex.Hex) =>
  Signature.verifyMessage({ address: Address.makeUnsafe(ACCOUNT), message: MESSAGE, signature });

export const serverVerifies = (signature: Hex.Hex) =>
  verified(signature).pipe(Effect.provide(node()), Effect.runPromise);
export const serverVerifiesSiwe = (signature: Hex.Hex, body: Siwe.Signed) =>
  Siwe.nonce.pipe(
    Effect.andThen(verified(signature)),
    Effect.andThen(Siwe.verify(body, { domain: options.domain })),
    Effect.provide(Layer.merge(Siwe.Nonces.memory(), node())),
    Effect.runPromise,
  );

// A page that lists the wallets of the browser, connects one, and pays with it. Then the same page
// with a wallet on a phone, then opened inside a Safe, then paying from a Safe of the user.

const payment = () => Tx.send({ to: Address.makeUnsafe(TO), value: 1n });
const page = <E>(wallets: Layer.Layer<Wallets.Wallets, E>) =>
  Layer.merge(Connection.page({ wallets }), node());
const relay = { projectId: "a project id", metadata: APP };
const phone = () =>
  WalletConnect.layer({ ...relay, chains: [mainnet] }).pipe(
    Layer.provide([Wallets.storage, Socket.layerWebSocketConstructorGlobal]),
  );
const withPhone = () =>
  Wallets.all([Wallets.browser, WalletConnect.wallets]).pipe(Layer.provide(phone()));
const pays = <E>(wallet: Wallets.Wallet, wallets: Layer.Layer<Wallets.Wallets, E>) =>
  Connection.connect(wallet).pipe(
    Effect.andThen(payment()),
    Effect.provide(page(wallets)),
    Effect.runPromise,
  );

export const pagePays = (wallet: Wallets.Wallet) => pays(wallet, Wallets.browser);
export const pagePaysWithPhone = (wallet: Wallets.Wallet) => pays(wallet, withPhone());
export const pageConnectsPhone = (wallet: Wallets.Wallet) =>
  Connection.connect(wallet).pipe(
    Effect.provide(Connection.layer().pipe(Layer.provide(withPhone()))),
    Effect.runPromise,
  );

export const pageOfTwoLists = (wallet: Wallets.Wallet) =>
  pays(wallet, Wallets.all([Wallets.browser, Wallets.of([])]));
export const pageInSafe = (wallet: Wallets.Wallet, pending: Tx.Pending) =>
  Connection.connect(wallet).pipe(
    Effect.andThen(payment()),
    Effect.andThen(Stream.runCollect(SafeApp.changes(pending))),
    Effect.provide(
      page(Wallets.all([SafeApp.wallets, Wallets.browser]).pipe(Layer.provide(SafeApp.layer()))),
    ),
    Effect.provide(SafeApp.layer()),
    Effect.runPromise,
  );

const treasury = () => Safe.signer(Address.makeUnsafe(SAFE));
const queue = () => SafeQueue.hosted().pipe(Layer.provide(FetchHttpClient.layer));

export const sendFromSafe = () =>
  payment().pipe(
    Effect.provide(treasury()),
    Effect.provide(Layer.mergeAll(Signer.privateKey(Redacted.make(KEY)), queue(), node())),
    Effect.runPromise,
  );
export const pagePaysFromSafe = (wallet: Wallets.Wallet, waiting: Safe.Transaction) =>
  Connection.connect(wallet).pipe(
    Effect.andThen(Safe.info(Address.makeUnsafe(SAFE))),
    Effect.andThen(payment().pipe(Effect.provide(treasury()))),
    Effect.andThen(Stream.runCollect(Safe.changes(waiting))),
    Effect.provide(Layer.merge(page(Wallets.browser), queue())),
    Effect.runPromise,
  );

// A wallet with a key, for the apps that speak WalletConnect.

export const walletAnswers = (code: string) =>
  Effect.andThen(
    Wallet.pair(code),
    Wallet.run({
      onProposal: ({ approve }) =>
        Effect.flatMap(Signer.accounts, (accounts) => approve({ chains: [mainnet], accounts })),
      onRequest: Wallet.answer,
    }),
  ).pipe(
    Effect.provide(
      Wallet.layer(relay).pipe(
        Layer.provide([Wallets.storage, Socket.layerWebSocketConstructorGlobal]),
      ),
    ),
    Effect.provide(
      Layer.merge(
        Signer.privateKey(Redacted.make(KEY)),
        Transport.chains([http()]).pipe(Layer.provide(FetchHttpClient.layer)),
      ),
    ),
    Effect.runPromise,
  );

// The same payment from a smart account whose gas is paid, by the signer that owns it.

const sponsored = (owner: Layer.Layer<Signer.Signer | Signer.Digests, unknown>) => {
  const service = mainnet.pipe(Transport.http(GAS));
  return payment().pipe(
    Effect.provide(
      SmartAccount.sponsored(SmartAccount.coinbase()).pipe(
        Layer.provide([owner, Paymaster.layer(service), Bundler.layer(service)]),
        Layer.provideMerge(node()),
        Layer.provide(FetchHttpClient.layer),
      ),
    ),
    Effect.runPromise,
  );
};

export const sponsoredSignOnly = () => sponsored(SignOnly.privateKey(Redacted.make(KEY)));
export const sponsoredSigner = () => sponsored(Signer.privateKey(Redacted.make(KEY)));

// One balance of a token, with something the reads of a program can have.

const balanceOf = () => Erc20(Address.makeUnsafe(TOKENS[0])).balanceOf(Address.makeUnsafe(ACCOUNT));
const reads = <A, E>(program: Effect.Effect<A, E, Transport.Transport | Call.Reader>) =>
  program.pipe(Effect.provide(node()), Effect.runPromise);

export const read = () => reads(balanceOf());
export const readHydrated = (sent: Call.Dehydrated) =>
  reads(Call.hydrate(sent).pipe(Effect.andThen(balanceOf())));
export const readDehydrated = () => reads(balanceOf().pipe(Effect.andThen(Call.dehydrate)));
export const readRecorded = () => reads(balanceOf().pipe(Call.recorded));
export const readCcip = () =>
  balanceOf().pipe(
    Effect.provide(
      Call.ccipRead({ hosts: ["prices.example.com"] }).pipe(
        Layer.provideMerge(node()),
        Layer.provide(FetchHttpClient.layer),
      ),
    ),
    Effect.runPromise,
  );

// The names of ENS: a lookup alone, and a lookup beside a read.

const lookup = (name: string) =>
  Ens.address(name).pipe(Effect.provide(Ens.layer().pipe(Layer.provide(FetchHttpClient.layer))));

export const lookUp = (name: string) => reads(lookup(name));
export const readAndLookUp = (name: string) => reads(Effect.andThen(balanceOf(), lookup(name)));

// A page on two networks that connects a wallet and pays with it: with a list of its own, then with the
// button as a tag. Then a page made with effect/ui, without the component and with it.

const networks = () =>
  Transport.chains([mainnet.pipe(Transport.http(URL)), base.pipe(Transport.http(`${URL}/2`))]);
const paysOnBase = () => payment().pipe(Transport.on(base));

export const pageOnTwo = (wallet: Wallets.Wallet) =>
  Connection.connect(wallet).pipe(
    Effect.andThen(paysOnBase()),
    Effect.provide(Connection.page({ wallets: Wallets.browser })),
    Effect.provide(networks()),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  );

const tagged = <E>(
  wallets: Layer.Layer<Wallets.Wallets, E, Transport.Chains | HttpClient.HttpClient>,
) => {
  const runtime = ManagedRuntime.make(
    WalletUi.element().pipe(
      Layer.provideMerge(Connection.page({ wallets })),
      Layer.provideMerge(networks()),
      Layer.provide(FetchHttpClient.layer),
    ),
  );
  return runtime.runPromise(Effect.andThen(WalletUi.connect, paysOnBase()));
};

export const pageWithTag = () => tagged(Wallets.browser);

const Happened = UiSchema.TaggedEnum({ Paid: {} });
const paged = {
  name: "Page",
  model: Schema.Struct({ hasPaid: Schema.Boolean }),
  message: Happened,
} as const;

/** A page made with effect/ui, with a list of its own. */
export const pageOfUi = (container: Element, wallet: Wallets.Wallet) => {
  const Page = Html.component(paged).make({
    init: () => ({ hasPaid: false }),
    update: { Paid: ($) => $.evolve({ hasPaid: true }) },
    view: (h, { hasPaid }) => h.main(h.p(hasPaid ? "Paid" : "Not paid")),
  });
  return BrowserHost.mount(Page, {}, container).pipe(
    Layer.merge(Layer.effectDiscard(Effect.andThen(Connection.connect(wallet), paysOnBase()))),
    Layer.provide(Connection.page({ wallets: Wallets.browser })),
    Layer.provide(networks()),
    Layer.provide(FetchHttpClient.layer),
    Layer.launch,
    Effect.runFork,
  );
};

/** The same, with the button as one of its components. */
export const pageOfComponents = (container: Element) => {
  const Page = Html.component(paged).make({
    init: () => ({ hasPaid: false }),
    update: { Paid: ($) => $.evolve({ hasPaid: true }) },
    view: (h, { hasPaid }) =>
      h.main(
        WalletButton(h, {
          props: {},
          onEmit: {
            Connected: () => undefined,
            Disconnected: () => undefined,
            SwitchedNetwork: () => undefined,
          },
        }),
        h.p(hasPaid ? "Paid" : "Not paid"),
      ),
  });
  return BrowserHost.mount(Page, {}, container).pipe(
    Layer.merge(Layer.effectDiscard(Effect.andThen(WalletUi.connect, paysOnBase()))),
    Layer.provide(WalletUi.layer()),
    Layer.provide(Connection.page({ wallets: Wallets.browser })),
    Layer.provide(networks()),
    Layer.provide(FetchHttpClient.layer),
    Layer.launch,
    Effect.runFork,
  );
};

// The page of the tag again, with each kind of wallet beside those of the browser.

const kept = () => Layer.merge(Wallets.storage, Socket.layerWebSocketConstructorGlobal);
const phones = () => WalletConnect.layer(relay).pipe(Layer.provide(kept()));
const passkey = () => CoinbaseWallet.layer({ metadata: APP }).pipe(Layer.provide(kept()));

export const tagWithNoWallet = () => tagged(Wallets.of([]));
export const tagWithSafe = () =>
  tagged(Wallets.all([SafeApp.wallets, Wallets.browser]).pipe(Layer.provide(SafeApp.layer())));
export const tagWithPasskey = () =>
  tagged(Wallets.all([Wallets.browser, CoinbaseWallet.wallets]).pipe(Layer.provide(passkey())));
export const tagWithPhones = () =>
  tagged(Wallets.all([Wallets.browser, WalletConnect.wallets]).pipe(Layer.provide(phones())));
export const tagWithApps = () =>
  tagged(
    Wallets.all([Wallets.browser, WalletConnect.apps(popular), WalletConnect.wallets]).pipe(
      Layer.provide(phones()),
    ),
  );
export const tagWithDirectory = () =>
  tagged(
    Wallets.all([
      Wallets.browser,
      WalletConnect.apps(popular),
      WalletConnect.wallets,
      WalletConnect.directory(),
    ]).pipe(Layer.provide(phones())),
  );
export const tagWithEveryWallet = () =>
  tagged(
    Wallets.all([
      SafeApp.wallets,
      Wallets.browser,
      CoinbaseWallet.wallets,
      WalletConnect.apps(popular),
      WalletConnect.wallets,
    ]).pipe(Layer.provide([SafeApp.layer(), passkey(), phones()])),
  );
