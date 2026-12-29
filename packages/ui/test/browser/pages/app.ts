/**
 * The app of the pages, as somebody writes it: its wallets, and its networks. The people behind the
 * wallets are in the page too, and answer when the test says: `window.hand` is what a test holds.
 */
import { Cause, Effect, Exit, Layer, type ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { type Chain, Connection, Signer, Transport, Wallets } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { CoinbaseWallet } from "@ethect/core/coinbase";
import { WalletUi } from "@ethect/ui";
import { WalletConnect } from "@ethect/walletconnect";
import { rabby, rainbow } from "@ethect/walletconnect/apps";
import { Relay } from "@ethect/walletconnect/relay";
import type { Wallet } from "@ethect/walletconnect/wallet";
import { extension } from "./extension.ts";
import * as Phone from "./phone.ts";

// --- the app ----------------------------------------------------------------------------

const app = {
  metadata: { name: "Orchard", description: "Fruit", url: location.origin, icons: [] },
};

const Remote = Layer.mergeAll(
  CoinbaseWallet.layer(app),
  WalletConnect.onRelay(app).pipe(Layer.provide(Relay.memory)),
).pipe(Layer.provide(Wallets.storage));

const node = (chain: Chain.Chain) =>
  chain.pipe(Transport.http(`${location.origin}/node/${chain.id}`));

type Services = WalletUi.Needs | Signer.Signer | Wallet.Wallet;

export const App: Layer.Layer<Services, Signer.Error> = Connection.page({
  wallets: Wallets.all([
    Wallets.browser,
    CoinbaseWallet.wallets,
    WalletConnect.apps([rainbow, rabby]),
    WalletConnect.wallets,
  ]),
}).pipe(
  Layer.provideMerge(Remote),
  Layer.provideMerge(Phone.layer.pipe(Layer.provide(Relay.memory))),
  Layer.provideMerge(Transport.chains([node(mainnet), node(base)])),
  Layer.provide(FetchHttpClient.layer),
);

// --- its people ---------------------------------------------------------------------------

const metamask = extension(
  "MetaMask",
  "io.metamask",
  "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
  "orange",
);
const zerion = extension(
  "Zerion",
  "io.zerion.wallet",
  "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  "blue",
);

// a phone has no extension
if (!navigator.userAgent.includes("Mobile")) {
  window.addEventListener("eip6963:requestProvider", metamask.announce);
}

// --- the hand of a test ---------------------------------------------------------------------

type Runtime = ManagedRuntime.ManagedRuntime<Services | WalletUi.WalletUi, Signer.Error>;

/** What a test has in the page: the people, and the programs of the app. */
const makeHand = (runtime: Runtime) => {
  /** What was said, in order: how each program ended, and the events of the tag. */
  const said: Array<string> = [];
  const run = <A, E>(
    name: string,
    program: Effect.Effect<A, E, Services | WalletUi.WalletUi>,
    of: (a: A) => string,
  ) =>
    runtime.runFork(
      Effect.onExit(program, (exit) =>
        Effect.sync(() => {
          said.push(
            `${name}: ${Exit.match(exit, {
              onSuccess: of,
              onFailure: (cause) =>
                Cause.hasInterruptsOnly(cause)
                  ? "interrupted"
                  : ((Cause.squash(cause) as { _tag?: string })._tag ??
                    String(Cause.squash(cause))),
            })}`,
          );
        }),
      ),
    );
  for (const name of ["connected", "disconnected", "switchednetwork"]) {
    document.addEventListener(name, () => said.push(name));
  }
  return {
    /** Once the page lives: a press that comes before is lost. */
    ready: runtime.runPromise(Effect.void),
    said,
    metamask,
    zerion,
    phone: {
      ...Phone.phone,
      get asked() {
        return Phone.phone.asked;
      },
      scan: (uri: string) => runtime.runPromise(Phone.phone.scan(uri)),
    },
    /** A program that needs the person to be connected, and what it does `then`. Gives what interrupts it. */
    connect: (then = () => {}) => {
      const connected = Effect.tap(WalletUi.connect, () => Effect.sync(then));
      const fiber = run("connect", connected, ({ accounts }) => accounts[0]);
      return () => fiber.interruptUnsafe();
    },
    sign: () => void run("sign", Signer.signMessage("Hello"), (signature) => signature.slice(0, 6)),
    open: (panel: WalletUi.Panel) => void runtime.runFork(WalletUi.open(panel)),
    close: () => void runtime.runFork(WalletUi.close),
    /** Builds the interface again over the same app, and gives what releases it. */
    again: (options: WalletUi.ElementOptions): (() => void) => {
      const fiber = runtime.runFork(Layer.launch(WalletUi.element(options)));
      return () => fiber.interruptUnsafe();
    },
  };
};
export type Hand = ReturnType<typeof makeHand>;

declare global {
  interface Window {
    hand: Hand;
  }
}

/** Starts the app, and gives the page to the test. */
export const start = (runtime: Runtime): void => {
  window.hand = makeHand(runtime);
};
