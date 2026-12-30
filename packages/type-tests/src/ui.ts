/** The wallet interface as an application uses it: over its wallets and its chains, with nothing said twice. */
import { Address, type Call, Connection, Signer, Transport, Wallets } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import {
  Headless,
  WalletAccount,
  WalletButton,
  WalletList,
  WalletNetworks,
  WalletUi,
} from "@ethect/ui";
import * as Entry from "@ethect/ui";
import { en, type Language } from "@ethect/ui/locales";
import { Context, Effect, Layer, ManagedRuntime, Schema, type Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { AsyncResult } from "effect/reactivity";
import { Command, type Component, type Query, UiSchema } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
// an app that has no types for a style sheet still imports ours
import "@ethect/ui/styles.css";
import { expectType, type Same } from "./assert.js";

expectType<
  Same<
    keyof typeof Entry,
    | "AddressAvatar"
    | "Headless"
    | "WalletAccount"
    | "WalletAccountEvents"
    | "WalletAccountProps"
    | "WalletButton"
    | "WalletButtonEvents"
    | "WalletButtonProps"
    | "WalletList"
    | "WalletListEvents"
    | "WalletListProps"
    | "WalletNetworks"
    | "WalletNetworksEvents"
    | "WalletNetworksProps"
    | "WalletRequest"
    | "WalletRequestEvents"
    | "WalletRequestProps"
    | "WalletUi"
  >
>();

// --- the tag -------------------------------------------------------------------

// The wallets and the networks are those of the app: there is nothing to say again.
const Chains = Transport.chains([mainnet.pipe(Transport.http()), base.pipe(Transport.http())]);
const Wallet = Connection.page({ wallets: Wallets.browser });
const Tag = WalletUi.element();
const App = Tag.pipe(
  Layer.provideMerge(Wallet),
  Layer.provideMerge(Chains),
  Layer.provide(FetchHttpClient.layer),
);
export const runtime = ManagedRuntime.make(App);

// What it is made over, by name, in the error of an app that forgot one. What the tags read is there
// for a program too, with the cache that they share, and so is what the parts do.
expectType<
  Same<
    typeof Tag,
    Layer.Layer<
      | WalletUi.WalletUi
      | WalletUi.GetBalance
      | WalletUi.GetCapabilities
      | WalletUi.CopyCode
      | WalletUi.Move
      | WalletUi.Pick
      | WalletUi.Tell
      | Query.Cache,
      never,
      Connection.Connection | Wallets.Wallets | Transport.Chains | Call.Reader
    >
  >
>();

// All that a tag starts from, and it is plain data but for the names.
export const Mine = WalletUi.element({
  show: ["avatar", "name", "balance"],
  size: "small",
  networkButton: false,
  requests: false,
  mascot: false,
  theme: { accent: "light-dark(#0a4, #5e8)", radius: "12px", colorScheme: "dark" },
  language: { ...en, "button.connect": "Sign in" },
  locales: [en],
  profile: () => Effect.succeed({ name: "Alice" }),
});
// @ts-expect-error a variable of the look has a name
WalletUi.element({ theme: { colour: "red" } });
// @ts-expect-error what the button shows is one of four things
WalletUi.element({ show: ["picture"] });
// @ts-expect-error the button of the network has its icon, its icon and its name, or is not there
WalletUi.element({ networkButton: true });

// ENS is the program's: its layer, on the chain it is on.
const Named = WalletUi.element({ profile: WalletUi.ens });
expectType<
  Same<
    Layer.Services<typeof Named>,
    Connection.Connection | Wallets.Wallets | Transport.Chains | Call.Reader | Ens.Ens
  >
>();
export const WithNames = Named.pipe(
  Layer.provide(Ens.layer().pipe(Layer.provide(Transport.fromChains(mainnet)))),
  Layer.provideMerge(Wallet),
  Layer.provideMerge(Chains),
  Layer.provide(FetchHttpClient.layer),
);
// one that is ready made gives what a function of the app reads
WalletUi.element({
  profile: (address) => Effect.map(WalletUi.ens(address), ({ name = "Somebody" }) => ({ name })),
});
// a name from a server of the app: the layer asks for what it needs
class Names extends Context.Service<
  Names,
  { readonly of: (address: Address.Address) => Effect.Effect<string, "away"> }
>()("test/Names") {}
const FromServer = WalletUi.layer({
  profile: (address) =>
    Names.use((names) => Effect.map(names.of(address), (name) => ({ name, picture: "/me.png" }))),
});
expectType<Same<Layer.Services<typeof FromServer>, WalletUi.Needs | Names>>();
// @ts-expect-error a profile has a name and a picture, no other field
WalletUi.layer({ profile: () => Effect.succeed({ title: "Alice" }) });

// --- in a program --------------------------------------------------------------

export const hello = Effect.gen(function* () {
  const { accounts } = yield* WalletUi.connect;
  const signature = yield* Signer.signMessage("Hello");
  return { account: accounts[0], signature };
});
expectType<Same<Effect.Error<typeof WalletUi.connect>, Signer.Rejected>>();
runtime.runPromise(hello);
runtime.runPromise(Connection.switchChain(base));
runtime.runPromise(WalletUi.open("networks"));
runtime.runPromise(WalletUi.close);
// @ts-expect-error there are three panels
void (() => WalletUi.open("wallet"));
expectType<Same<Stream.Success<typeof WalletUi.changes>, WalletUi.State>>();

// a payment is over: the tags show what is left
runtime.runPromise(WalletUi.GetBalance.invalidate());
const balance = WalletUi.GetBalance.get({ address: Address.zero, chainId: base.id });
expectType<Same<Effect.Success<typeof balance>, bigint>>();
expectType<Same<Effect.Error<typeof balance>, WalletUi.Unavailable>>();
runtime.runPromise(balance);
const can = WalletUi.GetCapabilities.get({
  wallet: "injected",
  address: Address.zero,
  chainId: base.id,
});
expectType<Same<Effect.Success<typeof can>, ReadonlyArray<WalletUi.Capability>>>();
runtime.runPromise(can);
// @ts-expect-error a wallet can do something for an account of its own: it is named
WalletUi.GetCapabilities.get({ address: Address.zero, chainId: base.id });
// @ts-expect-error an account has an address
WalletUi.GetBalance.get({ address: "alice", chainId: base.id });

// --- a language ----------------------------------------------------------------

export const mine: Language = { ...en, "button.connect": "Sign in" };
// @ts-expect-error a text that is not there
export const typo: Language = { ...en, "button.conect": "Sign in" };
// a text that is missing is said in English, so one that a later version adds breaks no translation
export const short: Language = { locale: "nl", "button.connect": "Verbinden" };
// @ts-expect-error who wants to be told of each asks for it
export const whole: Required<Language> = short;

// --- in an app made with effect/ui ----------------------------------------------

const Header = Html.component({
  name: "Header",
  model: Schema.Struct({ chainId: Schema.NullOr(Schema.Number), isPicking: Schema.Boolean }),
  message: UiSchema.TaggedEnum({
    Moved: { chainId: Schema.Number },
    Left: {},
    Closed: {},
  }),
}).make({
  init: () => ({ chainId: null, isPicking: true }),
  update: {
    Moved: ($, { chainId }) => $.evolve({ chainId }),
    Left: ($) => $.evolve({ chainId: null }),
    Closed: ($) => $.evolve({ isPicking: false }),
  },
  view: (h, { isPicking }) =>
    h.header(
      WalletButton(h, {
        props: { show: ["avatar", "name", "balance"], theme: { accent: "rebeccapurple" } },
        onEmit: {
          Connected: ({ chainId }) => ({ _tag: "Moved", chainId }) as const,
          SwitchedNetwork: ({ chainId }) => ({ _tag: "Moved", chainId }) as const,
          Disconnected: () => ({ _tag: "Left" }) as const,
        },
      }),
      isPicking &&
        WalletList(h, {
          props: { canClose: true },
          onEmit: {
            Connected: ({ chainId }) => ({ _tag: "Moved", chainId }) as const,
            RequestedClose: () => ({ _tag: "Closed" }) as const,
            RequestedBack: () => undefined,
          },
        }),
      WalletAccount(h, {}),
      WalletNetworks(h, {}),
    ),
});
// What the components need, which the layer of the app gives.
expectType<
  Same<
    Component.Requirements<typeof Header>,
    WalletUi.WalletUi | WalletUi.GetBalance | WalletUi.GetCapabilities
  >
>();
export const mounted = BrowserHost.mount(Header, {}, document.body).pipe(
  Layer.provide(WalletUi.layer()),
  Layer.provide(Wallet),
  Layer.provide(Chains),
  Layer.provide(FetchHttpClient.layer),
);

// The balance in a part of its own, which has the button read it again too.
class Pay extends Command.Service<Pay>()("test/Pay", {
  args: { wei: Schema.BigInt },
  invalidates: () => [WalletUi.GetBalance],
}) {}
const Payment = Html.component({
  name: "Payment",
  props: Schema.Struct({ payer: Address.wireSchema }),
  model: Schema.Null,
  message: UiSchema.TaggedEnum({ ClickedPay: {} }),
  queries: {
    balance: {
      query: WalletUi.GetBalance,
      args: ({ props }) => ({ address: props.payer, chainId: base.id }),
    },
  },
}).make({
  init: () => null,
  update: { ClickedPay: ($) => $.run(Pay.make({ wei: 1n })) },
  view: (h) =>
    h.p(
      AsyncResult.builder(h.queries.balance)
        .onSuccess((wei) => {
          expectType<Same<typeof wei, bigint>>();
          return `You have ${wei} wei`;
        })
        .onErrorTag("WalletUiUnavailable", ({ message }) => `Not read: ${message}`)
        .orNull(),
      h.button.on("click", { _tag: "ClickedPay" }).children("Pay"),
    ),
});
expectType<Same<Component.Requirements<typeof Payment>, WalletUi.GetBalance | Pay>>();
export const paying = BrowserHost.mount(Payment, { payer: Address.zero }, document.body).pipe(
  Layer.provide(WalletUi.layer()),
  Layer.provide(Pay.toLayer(() => Effect.void)),
  Layer.provide(Wallet),
  Layer.provide(Chains),
  Layer.provide(FetchHttpClient.layer),
);

// --- your own markup -------------------------------------------------------------

// A component made over the parts goes in any view, with the messages of that view.
const MyWallets = <M>(h: Html.H<M>) =>
  Headless.WalletList(h, {
    onEmit: () => undefined,
    view: ({ screen, ...parts }) => {
      expectType<Same<typeof screen, Headless.Screen>>();
      return parts
        .root(h.section)
        .children(
          parts.title(h.h2),
          ...screen.wallets.map((wallet) =>
            parts
              .wallet(h.button.key(wallet.id), wallet)
              .children(parts.icon(h.img, wallet), h.bdi(wallet.name)),
          ),
          parts.action(h.button),
          parts.back(h.button),
        );
    },
  });
const MyButton = Html.component({
  name: "MyButton",
  model: Schema.Struct({ chainId: Schema.NullOr(Schema.Number) }),
  message: UiSchema.TaggedEnum({ Moved: { chainId: Schema.Number }, Left: {} }),
}).make({
  init: () => ({ chainId: null }),
  update: {
    Moved: ($, { chainId }) => $.evolve({ chainId }),
    Left: ($) => $.evolve({ chainId: null }),
  },
  view: (h) =>
    Headless.WalletButton(h, {
      props: { balance: true },
      onEmit: {
        Connected: ({ chainId }) => ({ _tag: "Moved", chainId }) as const,
        SwitchedNetwork: ({ chainId }) => ({ _tag: "Moved", chainId }) as const,
        Disconnected: () => ({ _tag: "Left" }) as const,
      },
      view: (parts) =>
        parts.root(h.div).children(
          parts.button(h.button),
          parts.portal(h.div)?.children(
            parts.popup(h.div).children(
              // a panel of yours beside one that is drawn
              parts.panels(h, {
                wallets: MyWallets,
                account: (h) => WalletAccount(h, {}),
                networks: (h) => WalletNetworks(h, {}),
              }),
            ),
          ),
        ),
    }),
});
// The layer that draws nothing gives all that they need, over what the tag is made over.
const Bare = Headless.layer();
expectType<Same<Layer.Services<typeof Bare>, WalletUi.Needs>>();
expectType<
  Same<Exclude<Component.Requirements<typeof MyButton>, Layer.Success<typeof Bare>>, never>
>();
export const mountedMine = BrowserHost.mount(MyButton, {}, document.body).pipe(
  Layer.provide(Bare),
  Layer.provide(Wallet),
  Layer.provide(Chains),
  Layer.provide(FetchHttpClient.layer),
);

// --- your own markup, without effect/ui --------------------------------------------

declare const state: WalletUi.State;
const screen = Headless.screenOf(state, "injected", { language: short, system: "ios" });
const network = Headless.networkScreenOf(state, base.id);
const request = Headless.requestOf(state);
expectType<Same<typeof screen, Headless.Screen>>();
expectType<Same<typeof network, Headless.NetworkScreen>>();
expectType<Same<typeof request, Headless.RequestScreen | undefined>>();
expectType<Same<ReturnType<typeof Headless.accountOf>, Headless.Account | undefined>>();
expectType<Same<ReturnType<typeof Headless.walletsOf>, ReadonlyArray<Headless.Wallet>>>();
expectType<Same<ReturnType<typeof Headless.networksOf>, ReadonlyArray<Headless.Network>>>();
// a program picks and moves with the service, on the runtime of the page
runtime.runPromise(WalletUi.WalletUi.use((ui) => ui.pick("injected")));
if (screen.action?.isReady) runtime.runPromise(screen.action.run);

// Each kind of screen is drawn by the same function: they have one base.
const drawn = ({ title, text, hint, action }: Headless.Screen | Headless.NetworkScreen) => [
  title,
  text,
  hint,
  action?.text,
];
drawn(screen);
drawn(network);
// A later version may have another screen: a `switch` has a `default`, and one that says that it has
// seen them all does not compile, today and not with that version.
export const drawnEach = (): ReadonlyArray<string | undefined> => {
  switch (screen._tag) {
    case "Wallets":
      return screen.wallets.map(({ name }) => name);
    default:
      return drawn(screen);
  }
};
export const drawnAll = (): string => {
  switch (screen._tag) {
    case "Wallets":
    case "AllWallets":
    case "NoWallet":
    case "Confirm":
    case "Blocked":
    case "Scan":
    case "App":
    case "Failed":
      return screen.title;
    default:
      // @ts-expect-error there may be another one
      return screen._tag satisfies never;
  }
};
// Why a wallet did not go to a network is an object, as every reason is.
type Moving = NonNullable<WalletUi.State["moving"]>;
expectType<Same<Moving["failure"], NonNullable<Headless.NetworkScreen["failure"]> | null>>();
