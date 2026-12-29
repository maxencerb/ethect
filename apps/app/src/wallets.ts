import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Connection, Eip1193, Transport, Wallets } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { CoinbaseWallet } from "@ethect/core/coinbase";
import { Ens } from "@ethect/core/ens";
import { SafeApp } from "@ethect/core/safe";
import { WalletUi } from "@ethect/ui";
import { WalletConnect } from "@ethect/walletconnect";
import { popular } from "@ethect/walletconnect/apps";
import { Relay } from "@ethect/walletconnect/relay";
import { networks, Nodes } from "./networks.ts";

const DEV = import.meta.env.DEV;

/** What a phone, the popup and Safe{Wallet} show of this page. */
const app = {
  metadata: {
    name: "ethect",
    description: "One button for every kind of wallet",
    url: location.origin,
    icons: [`${location.origin}/icon.png`],
  },
};

/** The phones, through the relay of Reown. */
const Phones = WalletConnect.layer({
  ...app,
  projectId: import.meta.env["VITE_REOWN_PROJECT_ID"],
});

/** The wallets that are not extensions. `vp dev` has a stand-in for each. */
const Remote = Layer.mergeAll(
  SafeApp.layer(DEV ? { origins: [`http://${location.host}`] } : {}),
  CoinbaseWallet.layer(DEV ? { ...app, url: `${location.origin}/stand-ins/popup.html` } : app),
  DEV
    ? WalletConnect.onRelay(app).pipe(
        Layer.provide(Relay.acrossTabs(Relay.webSocket(`ws://${location.host}/__stand-ins/relay`))),
      )
    : Phones,
);

/** In development: the first key of the local node, which signs without asking. */
const LocalKey = Layer.unwrap(
  Effect.gen(function* () {
    const { request } = yield* Transport.Transport;
    const { provider } = yield* Eip1193.make((method, params) =>
      request(method === "eth_requestAccounts" ? "eth_accounts" : method, params as []),
    );
    return Wallets.of([{ id: "local", name: "Local key", provider: Effect.succeed(provider) }]);
  }),
).pipe(Layer.provide(Transport.fromChains(networks[0]!)));

/** Every wallet, in the order of the list. */
const every = Wallets.all([
  SafeApp.wallets, // the Safe around the page
  Wallets.browser, // the extensions, or the app that the page is open in
  CoinbaseWallet.wallets, // a passkey, in a popup
  WalletConnect.apps(popular), // the apps of a phone, each with its name
  WalletConnect.wallets, // any other one, by its code
  // hundreds more, once somebody asks for all wallets
  DEV ? LocalKey : WalletConnect.directory().pipe(Layer.provide(Phones)),
]);

/**
 * The button, with the name and the picture that an account has in ENS. A name can send its reader to
 * a server of its owner: `hosts` lets nobody be asked, as the policy of the page does.
 */
const Button = WalletUi.layer({ profile: WalletUi.ens }).pipe(
  Layer.provide(Ens.layer({ hosts: [] })),
  Layer.provide(Transport.fromChains(mainnet)),
);

/** The button, the wallet that is connected, and the nodes of its networks. */
export const Wallet = (DEV ? WalletUi.layer() : Button).pipe(
  Layer.provideMerge(Connection.page({ wallets: every })),
  Layer.provide(Remote),
  Layer.provide(Wallets.storage),
  Layer.provideMerge(Nodes),
  Layer.provideMerge(FetchHttpClient.layer),
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);
