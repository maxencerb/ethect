// What @ethect/ui exports. Written by `vp run api`.

// @ethect/ui/Headless
export { type ShownAccount as Account, type Action, type ShownBalance as Balance, For, type ShownNetwork as Network, type NetworkScreen, type PanelViews, type RequestScreen, type Screen, type ShownWallet as Wallet, WalletAccount, WalletAccountEvents, WalletAccountProps, WalletButton, WalletButtonEvents, WalletButtonProps, WalletCode, WalletCodeProps, WalletList, WalletListEvents, WalletListProps, WalletNetworks, WalletNetworksEvents, WalletNetworksProps, WalletRequest, WalletRequestEvents, WalletRequestProps, accountOf, bare as layer, networkScreenOf, networksOf, qr, requestOf, screenOf, start, systemOf, walletsOf };

// @ethect/ui/WalletUi
export interface Options<R = never> extends Look {
  readonly profile?: (address: Address.Address) => Effect.Effect<{
    readonly name?: string;
    readonly picture?: string;
  }, unknown, R>;
}
export interface ElementOptions<R = never> extends Options<R>, WalletButtonProps {
  readonly locales?: ReadonlyArray<Language>;
}
export type Needs = Connection.Connection | Wallets.Wallets | Transport.Chains | Call.Reader;
export type Services = WalletUi | GetBalance | GetCapabilities | CopyCode | Move | Pick | Tell;
export declare const layer: <R = never>(options?: Options<R>) => Layer.Layer<Services, never, Needs | R>;
export declare const element: <R = never>(options?: ElementOptions<R>) => Layer.Layer<Services | Query.Cache, never, Needs | R>;
export declare const connect: Effect.Effect<Connection.Connected, Signer.Rejected, WalletUi>;
export declare const open: (panel: Panel) => Effect.Effect<void, never, WalletUi>;
export declare const close: Effect.Effect<void, never, WalletUi>;
export declare const changes: Stream.Stream<State, never, WalletUi>;
export declare const ens: (address: Address.Address) => Effect.Effect<{
  readonly name?: string;
  readonly picture?: string;
}, Ens.Error | Transport.Error, Ens.Ens>;
export { Capability, Code, CopyCode, Device, Failure, GetBalance, GetCapabilities, Move, Moving, MovingFailure, Network, Panel, Pick, Picked, Profile, Shown, State, Tell, type Told, Unavailable, Waiting, WalletUi, commands };

// @ethect/ui
export * as Headless from "./Headless.mjs";
export * as WalletUi from "./WalletUi.mjs";
export * from "./AddressAvatar.mjs";
export * from "./WalletAccount.mjs";
export * from "./WalletButton.mjs";
export * from "./WalletList.mjs";
export * from "./WalletNetworks.mjs";
export * from "./WalletRequest.mjs";

// @ethect/ui/locales
export { type Language, ar, de, en, fr, ja };

// @ethect/ui/react
type Heard<Tag extends WalletButtonEvents["_tag"]> = (event: CustomEvent<Extract<WalletButtonEvents, {
  readonly _tag: Tag;
}>>) => void;
export interface EthectWalletAttributes extends DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> {
  readonly locale?: string | undefined;
  readonly show?: string | undefined;
  readonly size?: "normal" | "small" | undefined;
  readonly "network-button"?: "icon" | "name" | "false" | undefined;
  readonly requests?: "true" | "false" | undefined;
  readonly onconnected?: Heard<"Connected"> | undefined;
  readonly ondisconnected?: Heard<"Disconnected"> | undefined;
  readonly onswitchednetwork?: Heard<"SwitchedNetwork"> | undefined;
}
declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "ethect-wallet": EthectWalletAttributes;
    }
  }
}

// named above: AddressAvatar
export declare const AddressAvatar: <M>(h: Html.H<M>, { address, size }: {
  readonly address: Address.Address;
  readonly size?: number;
}) => Html.VoidElement<M, never, Html.EventsOf<"img">, HTMLImageElement, "img">;

// named above: WalletAccount
export declare const WalletAccount: Component.Component<"WalletAccount", WalletAccountProps, null, {
  readonly _tag: "Disconnected";
} | {
  readonly _tag: "RequestedBack";
} | {
  readonly _tag: "RequestedClose";
} | {
  readonly _tag: "RequestedNetworks";
} | {
  readonly _tag: "RequestedWallets";
}, {
  readonly _tag: "Disconnected";
} | {
  readonly _tag: "RequestedBack";
} | {
  readonly _tag: "RequestedClose";
} | {
  readonly _tag: "RequestedNetworks";
} | {
  readonly _tag: "RequestedWallets";
}, GetBalance | GetCapabilities | WalletUi, import("effect/ui/html/Html").Elements, {}, never>;
export { WalletAccountEvents, WalletAccountProps };

// named above: WalletButton
export declare const WalletButton: Component.Component<"WalletButton", WalletButtonProps, null, {
  readonly _tag: "Disconnected";
} | {
  readonly _tag: "Connected";
  readonly wallet: string;
  readonly accounts: readonly [import("@ethect/core/Address").Address, ...import("@ethect/core/Address").Address[]];
  readonly chainId: number;
} | {
  readonly _tag: "SwitchedNetwork";
  readonly chainId: number;
}, {
  readonly _tag: "Disconnected";
} | {
  readonly _tag: "Connected";
  readonly wallet: string;
  readonly accounts: readonly [import("@ethect/core/Address").Address, ...import("@ethect/core/Address").Address[]];
  readonly chainId: number;
} | {
  readonly _tag: "SwitchedNetwork";
  readonly chainId: number;
}, GetBalance | GetCapabilities | WalletUi, import("effect/ui/html/Html").Elements, {}, never>;
export { WalletButtonEvents, WalletButtonProps };

// named above: WalletList
export declare const WalletList: Component.Component<"WalletList", WalletListProps, null, {
  readonly _tag: "RequestedBack";
} | {
  readonly _tag: "RequestedClose";
} | {
  readonly _tag: "Connected";
  readonly wallet: string;
  readonly accounts: readonly [import("@ethect/core/Address").Address, ...import("@ethect/core/Address").Address[]];
  readonly chainId: number;
}, {
  readonly _tag: "RequestedBack";
} | {
  readonly _tag: "RequestedClose";
} | {
  readonly _tag: "Connected";
  readonly wallet: string;
  readonly accounts: readonly [import("@ethect/core/Address").Address, ...import("@ethect/core/Address").Address[]];
  readonly chainId: number;
}, WalletUi, import("effect/ui/html/Html").Elements, {}, never>;
export { WalletListEvents, WalletListProps };

// named above: WalletNetworks
export declare const WalletNetworks: Component.Component<"WalletNetworks", WalletNetworksProps, null, {
  readonly _tag: "RequestedBack";
} | {
  readonly _tag: "RequestedClose";
} | {
  readonly _tag: "Switched";
  readonly chainId: number;
}, {
  readonly _tag: "RequestedBack";
} | {
  readonly _tag: "RequestedClose";
} | {
  readonly _tag: "Switched";
  readonly chainId: number;
}, WalletUi, import("effect/ui/html/Html").Elements, {}, never>;
export { WalletNetworksEvents, WalletNetworksProps };

// named above: WalletRequest
export declare const WalletRequest: Component.Component<"WalletRequest", WalletRequestProps, null, {
  readonly _tag: "Closed";
}, {
  readonly _tag: "Closed";
}, WalletUi, import("effect/ui/html/Html").Elements, {}, never>;
export { WalletRequestEvents, WalletRequestProps };

// named above: headless/WalletAccount
export declare const WalletAccount: Component.Headless<WalletAccountProps, {
  readonly _tag: "Disconnected";
} | {
  readonly _tag: "RequestedBack";
} | {
  readonly _tag: "RequestedClose";
} | {
  readonly _tag: "RequestedNetworks";
} | {
  readonly _tag: "RequestedWallets";
}, {
  account: ShownAccount | undefined;
  balance: ShownBalance | undefined;
  can: {
    name: ("atomic" | "auxiliaryFunds" | "paymasterService") | (string & {});
    text: string;
  }[];
  root: import("effect/ui/View").Part<"article" | "aside" | "div" | "form" | "main" | "section" | "span", [], never>;
  title: import("effect/ui/View").Part<"h1" | "h2" | "h3", [], never>;
  name: import("effect/ui/View").Part<"bdi" | "div" | "p" | "span" | "strong", [], never>;
  avatar: import("effect/ui/View").Part<"img", [], import("effect/Scope").Scope>;
  copy: import("effect/ui/View").Part<"button", [], never>;
  networks: import("effect/ui/View").OptionalPart<"button", [], never>;
  wallets: import("effect/ui/View").OptionalPart<"button", [], never>;
  explorer: import("effect/ui/View").OptionalPart<"a", [], never>;
  disconnect: import("effect/ui/View").Part<"button", [], never>;
  back: import("effect/ui/View").OptionalPart<"button", [], never>;
  close: import("effect/ui/View").Part<"button", [], never>;
  isCopied: boolean;
}, GetBalance | GetCapabilities | Tell | WalletUi, never, never, never, never, never, {
  readonly state: State;
  readonly left: State | null;
  readonly isCopied: boolean;
}, {
  readonly _tag: "ClickedBack";
} | {
  readonly _tag: "ClickedClose";
} | {
  readonly _tag: "ClickedCopyAddress";
} | {
  readonly _tag: "ClickedDisconnect";
} | {
  readonly _tag: "ClickedNetwork";
} | {
  readonly _tag: "ClickedSwitchWallet";
} | {
  readonly _tag: "CopiedAddress";
} | {
  readonly _tag: "PassedCopied";
} | {
  readonly _tag: "PassedLeft";
} | {
  readonly _tag: "ChangedState";
  readonly state: State;
}, {
  readonly balance: Component.QueryOne<typeof GetBalance>;
  readonly capabilities: Component.QueryOne<typeof GetCapabilities>;
}>;
export { WalletAccountEvents, WalletAccountProps };

// named above: headless/WalletButton
export declare const WalletButton: import("effect/ui/Component").Headless<WalletButtonProps, {
  readonly _tag: "Disconnected";
} | {
  readonly _tag: "Connected";
  readonly wallet: string;
  readonly accounts: readonly [import("@ethect/core/Address").Address, ...import("@ethect/core/Address").Address[]];
  readonly chainId: number;
} | {
  readonly _tag: "SwitchedNetwork";
  readonly chainId: number;
}, {
  account: ShownAccount | undefined;
  balance: ShownBalance | undefined;
  waitsFor: string | undefined;
  root: import("effect/ui/View").Part<"article" | "aside" | "div" | "form" | "main" | "section" | "span", [], WalletUi>;
  button: (<B extends import("effect/ui/View").PartTarget<"button">>(element: B) => ReturnType<B["attr"]> | ReturnType<ReturnType<B["attr"]>["attr"]>) & globalThis.Pick<import("effect/ui/View").Part<"button", [], never>, "~R">;
  avatar: import("effect/ui/View").Part<"img", [], import("effect/Scope").Scope>;
  network: (<B extends import("effect/ui/View").PartTarget<"button">>(element: B) => ReturnType<B["attr"]> | ReturnType<ReturnType<B["attr"]>["attr"]>) & globalThis.Pick<import("effect/ui/View").Part<"button", [], never>, "~R">;
  status: import("effect/ui/View").Part<"div" | "p" | "span", [], never>;
  portal: (<B extends import("effect/ui/View").PartTarget<"div">>(element: B) => ReturnType<B["attr"]> | undefined) & globalThis.Pick<import("effect/ui/View").Part<"div", [], never>, "~R">;
  backdrop: import("effect/ui/View").OptionalPart<"div", [], never>;
  viewport: import("effect/ui/View").Part<"div", [], never>;
  popup: (<B extends import("effect/ui/View").PartTarget<"div">>(element: B) => ReturnType<ReturnType<B["attr"]>["attr"]>) & globalThis.Pick<import("effect/ui/View").Part<"div", [], never>, "~R">;
  panels: <M, W extends import("effect/ui/View").Input<M, any>, A extends import("effect/ui/View").Input<M, any>, N extends import("effect/ui/View").Input<M, any>>(h: import("effect/ui/html/Html").H<M>, views: PanelViews<M, W, A, N>) => false | import("effect/ui/html/Html").Element<M, import("effect/ui/View").Requirements<A | N | W>, import("effect/ui/html/Html").Events, HTMLDivElement, "div">;
  close: import("effect/ui/View").Part<"button", [], never>;
  panel: Panel | (string & {}) | null;
  opened: string;
  comes: "back" | "on" | undefined;
  canGoBack: boolean;
  isKnown: boolean;
  hasNetworks: boolean;
  isNarrow: boolean;
}, GetBalance | Pick | Tell | WalletUi, {
  readonly _tag: "RequestedBack";
} | {
  readonly _tag: "RequestedClose";
} | {
  readonly _tag: "RequestedPanel";
  readonly panel: "account" | "networks" | "wallets";
}, import("effect/ui/Component").Shared<"Dialog"> | import("effect/ui/Component").Shared<"Drawer"> | import("effect/ui/Component").Shared<"WalletButton">, {
  readonly canGoBack: boolean;
}, never, import("effect/ui/Component").SharedKey<"WalletButton", {
  readonly canGoBack: boolean;
}, {
  readonly _tag: "RequestedBack";
} | {
  readonly _tag: "RequestedClose";
} | {
  readonly _tag: "RequestedPanel";
  readonly panel: "account" | "networks" | "wallets";
}, never, import("effect/ui/Component").Shared<"WalletButton">>, {
  readonly state: State;
  readonly device: {
    readonly system: "android" | "ios" | "other";
    readonly isNarrow: boolean;
  };
  readonly panel: "account" | "networks" | "wallets" | null;
  readonly before: "account" | "networks" | "wallets" | null;
  readonly from: "account" | "networks" | "wallets" | null;
  readonly isByNetwork: boolean;
  readonly opened: number;
  readonly status: string;
}, {
  readonly _tag: "ClickedButton";
} | {
  readonly _tag: "ClickedNetwork";
} | {
  readonly _tag: "RequestedBack";
} | {
  readonly _tag: "RequestedClose";
} | {
  readonly _tag: "SettledPanel";
} | {
  readonly _tag: "ChangedDevice";
  readonly device: {
    readonly system: "android" | "ios" | "other";
    readonly isNarrow: boolean;
  };
} | {
  readonly _tag: "ChangedState";
  readonly state: State;
} | {
  readonly _tag: "RequestedOpen";
  readonly panel: "account" | "networks" | "wallets";
} | {
  readonly _tag: "RequestedPanel";
  readonly panel: "account" | "networks" | "wallets";
}, {
  readonly balance: import("effect/ui/Component").QueryOne<typeof GetBalance>;
}>;
export { type PanelViews, WalletButtonEvents, WalletButtonProps };

// named above: headless/WalletCode
export interface WalletCodeProps extends Speaks {
  readonly request: number | null;
  readonly opens: "link" | "code" | "nothing" | {
    readonly link: string;
  };
}
export declare const WalletCodeProps: Schema.Codec<WalletCodeProps>;
export declare const WalletCode: import("effect/ui/Component").Headless<WalletCodeProps, never, {
  uri: Redacted.Redacted<string> | undefined;
  picture: import("effect/ui/View").Part<"img", [], never>;
  link: import("effect/ui/View").OptionalPart<"a", [], never>;
}, Tell | WalletUi, never, never, never, never, never, {
  readonly code: {
    readonly id: number;
    readonly uri: Redacted.Redacted<string>;
    readonly link?: Redacted.Redacted<string>;
  } | null;
}, {
  readonly _tag: "FollowedLink";
} | {
  readonly _tag: "ChangedCode";
  readonly code: {
    readonly id: number;
    readonly uri: Redacted.Redacted<string>;
    readonly link?: Redacted.Redacted<string>;
  } | null;
}, {}>;

// named above: headless/WalletList
export declare const WalletList: Component.Headless<WalletListProps, {
  readonly _tag: "RequestedBack";
} | {
  readonly _tag: "RequestedClose";
} | {
  readonly _tag: "Connected";
  readonly wallet: string;
  readonly accounts: readonly [import("@ethect/core/Address").Address, ...import("@ethect/core/Address").Address[]];
  readonly chainId: number;
}, {
  screen: Screen;
  root: import("effect/ui/View").Part<"article" | "aside" | "div" | "form" | "main" | "section" | "span", [], WalletUi>;
  title: import("effect/ui/View").Part<"h1" | "h2" | "h3", [], never>;
  text: import("effect/ui/View").OptionalPart<"div" | "p" | "span", [], never>;
  action: import("effect/ui/View").OptionalPart<"button", [], never>;
  wallet: import("effect/ui/View").Part<"button", [Pick<ShownWallet, "id" | "isPressed">], never>;
  icon: import("effect/ui/View").Part<"img", [Pick<ShownWallet, "icon">], import("effect/Scope").Scope>;
  store: import("effect/ui/View").OptionalPart<"a", [Pick<ShownWallet, "name" | "store">], never>;
  search: import("effect/ui/View").OptionalPart<"input", [], never>;
  copy: import("effect/ui/View").OptionalPart<"button", [], never>;
  all: import("effect/ui/View").OptionalPart<"button", [], never>;
  none: import("effect/ui/View").OptionalPart<"button", [], never>;
  back: import("effect/ui/View").OptionalPart<"button", [], never>;
  close: import("effect/ui/View").Part<"button", [], never>;
  wallets: readonly ShownWallet[];
  isKnown: boolean;
  isPhone: boolean;
  isCopied: boolean;
  comes: "back" | "on";
}, CopyCode | Pick$1 | Tell | WalletUi, never, never, never, never, never, {
  readonly state: State;
  readonly device: {
    readonly system: "android" | "ios" | "other";
    readonly isNarrow: boolean;
  };
  readonly step: {
    readonly _tag: "AllWallets";
  } | {
    readonly _tag: "NoWallet";
  } | {
    readonly _tag: "Wallets";
  } | {
    readonly _tag: "Wallet";
    readonly id: string;
  };
  readonly from: "AllWallets" | "NoWallet" | "Wallets";
  readonly isBack: boolean;
  readonly search: string;
  readonly order: readonly string[];
  readonly pressed: string | null;
  readonly isLong: boolean;
  readonly isCopied: boolean;
}, {
  readonly _tag: "ClickedAgain";
} | {
  readonly _tag: "ClickedAllWallets";
} | {
  readonly _tag: "ClickedBack";
} | {
  readonly _tag: "ClickedClose";
} | {
  readonly _tag: "ClickedCopyLink";
} | {
  readonly _tag: "ClickedLoadAgain";
} | {
  readonly _tag: "ClickedNoWallet";
} | {
  readonly _tag: "ClickedOpenWallet";
} | {
  readonly _tag: "CopiedLink";
} | {
  readonly _tag: "PassedAtOnce";
} | {
  readonly _tag: "PassedCopied";
} | {
  readonly _tag: "PassedLong";
} | {
  readonly _tag: "RequestedFocus";
} | {
  readonly _tag: "ChangedDevice";
  readonly device: {
    readonly system: "android" | "ios" | "other";
    readonly isNarrow: boolean;
  };
} | {
  readonly _tag: "ChangedState";
  readonly state: State;
} | {
  readonly _tag: "ClickedWallet";
  readonly id: string;
} | {
  readonly _tag: "UpdatedSearch";
  readonly search: string;
}, {}>;
export { WalletListEvents, WalletListProps };

// named above: headless/WalletNetworks
export declare const WalletNetworks: import("effect/ui/Component").Headless<WalletNetworksProps, {
  readonly _tag: "RequestedBack";
} | {
  readonly _tag: "RequestedClose";
} | {
  readonly _tag: "Switched";
  readonly chainId: number;
}, {
  screen: NetworkScreen;
  root: import("effect/ui/View").Part<"article" | "aside" | "div" | "form" | "main" | "section" | "span", [], never>;
  title: import("effect/ui/View").Part<"h1" | "h2" | "h3", [], never>;
  text: import("effect/ui/View").OptionalPart<"div" | "p" | "span", [], never>;
  action: import("effect/ui/View").OptionalPart<"button", [], never>;
  network: import("effect/ui/View").Part<"button", [Pick<ShownNetwork, "id" | "isCurrent">], never>;
  icon: import("effect/ui/View").Part<"img", [Pick<ShownNetwork, "icon" | "instead">], import("effect/Scope").Scope>;
  back: import("effect/ui/View").OptionalPart<"button", [], never>;
  close: import("effect/ui/View").Part<"button", [], never>;
  comes: "back" | "on";
}, Move | Tell | WalletUi, never, never, never, never, never, {
  readonly state: State;
  readonly device: {
    readonly system: "android" | "ios" | "other";
    readonly isNarrow: boolean;
  };
  readonly picked: number | null;
  readonly isBack: boolean;
}, {
  readonly _tag: "ClickedAgain";
} | {
  readonly _tag: "ClickedBack";
} | {
  readonly _tag: "ClickedClose";
} | {
  readonly _tag: "ClickedOpenWallet";
} | {
  readonly _tag: "ChangedDevice";
  readonly device: {
    readonly system: "android" | "ios" | "other";
    readonly isNarrow: boolean;
  };
} | {
  readonly _tag: "ChangedState";
  readonly state: State;
} | {
  readonly _tag: "ClickedNetwork";
  readonly chainId: number;
}, {}>;
export { WalletNetworksEvents, WalletNetworksProps };

// named above: headless/WalletRequest
export declare const WalletRequest: import("effect/ui/Component").Headless<WalletRequestProps, {
  readonly _tag: "Closed";
}, {
  request: RequestScreen | undefined;
  root: import("effect/ui/View").Part<"article" | "aside" | "div" | "form" | "main" | "section" | "span", [], WalletUi>;
  status: import("effect/ui/View").Part<"article" | "aside" | "div" | "form" | "main" | "section" | "span", [], never>;
  title: import("effect/ui/View").Part<"h1" | "h2" | "h3" | "p" | "span" | "strong", [], never>;
  text: import("effect/ui/View").OptionalPart<"div" | "p" | "span", [], never>;
  action: import("effect/ui/View").OptionalPart<"button", [], never>;
  close: import("effect/ui/View").Part<"button", [], never>;
  dialog: import("effect/ui/View").Part<"dialog", [], never>;
  isNarrow: boolean;
}, Tell | WalletUi, never, never, never, never, never, {
  readonly state: State;
  readonly device: {
    readonly system: "android" | "ios" | "other";
    readonly isNarrow: boolean;
  };
  readonly leads: boolean;
  readonly late: number | null;
  readonly long: number | null;
}, {
  readonly _tag: "ClickedClose";
} | {
  readonly _tag: "ClickedOpenWallet";
} | {
  readonly _tag: "ChangedDevice";
  readonly device: {
    readonly system: "android" | "ios" | "other";
    readonly isNarrow: boolean;
  };
} | {
  readonly _tag: "ChangedLead";
  readonly leads: boolean;
} | {
  readonly _tag: "ChangedState";
  readonly state: State;
} | {
  readonly _tag: "PassedAtOnce";
  readonly id: number;
} | {
  readonly _tag: "PassedLong";
  readonly id: number;
}, {}>;
export { WalletRequestEvents, WalletRequestProps };

// named above: headless/account.def
export interface WalletAccountProps extends Inside {}
export declare const WalletAccountProps: Schema.Codec<WalletAccountProps>;
export declare const WalletAccountEvents: UiSchema.TaggedEnum<{
  readonly Disconnected: Schema.TaggedStruct<"Disconnected", {}>;
  readonly RequestedBack: Schema.TaggedStruct<"RequestedBack", {}>;
  readonly RequestedClose: Schema.TaggedStruct<"RequestedClose", {}>;
  readonly RequestedNetworks: Schema.TaggedStruct<"RequestedNetworks", {}>;
  readonly RequestedWallets: Schema.TaggedStruct<"RequestedWallets", {}>;
}>;
export type WalletAccountEvents = typeof WalletAccountEvents.Type;

// named above: headless/button.def
export interface WalletButtonProps extends Speaks {
  readonly balance?: boolean;
  readonly initial?: Connection.State;
}
export declare const WalletButtonProps: Schema.Codec<WalletButtonProps, unknown>;
export declare const WalletButtonEvents: UiSchema.TaggedEnum<{
  readonly Connected: Schema.TaggedStruct<"Connected", {
    readonly wallet: Schema.String;
    readonly accounts: Schema.NonEmptyArray<Address.wireSchema>;
    readonly chainId: Schema.Number;
  }>;
  readonly Disconnected: Schema.TaggedStruct<"Disconnected", {}>;
  readonly SwitchedNetwork: Schema.TaggedStruct<"SwitchedNetwork", {
    readonly chainId: Schema.Number;
  }>;
}>;
export type WalletButtonEvents = typeof WalletButtonEvents.Type;

// named above: headless/button.parts
export interface PanelViews<M, W extends View.Input<M, any>, A extends View.Input<M, any>, N extends View.Input<M, any>> {
  readonly wallets: (h: Html.H<M>) => W;
  readonly account: (h: Html.H<M>) => A;
  readonly networks: (h: Html.H<M>) => N;
}

// named above: headless/list.def
export interface WalletListProps extends Inside {}
export declare const WalletListProps: Schema.Codec<WalletListProps>;
export declare const WalletListEvents: UiSchema.TaggedEnum<{
  readonly Connected: Schema.TaggedStruct<"Connected", {
    readonly wallet: Schema.String;
    readonly accounts: Schema.NonEmptyArray<Address.wireSchema>;
    readonly chainId: Schema.Number;
  }>;
  readonly RequestedBack: Schema.TaggedStruct<"RequestedBack", {}>;
  readonly RequestedClose: Schema.TaggedStruct<"RequestedClose", {}>;
}>;
export type WalletListEvents = typeof WalletListEvents.Type;

// named above: headless/networks.def
export interface WalletNetworksProps extends Inside {}
export declare const WalletNetworksProps: Schema.Codec<WalletNetworksProps>;
export declare const WalletNetworksEvents: UiSchema.TaggedEnum<{
  readonly RequestedBack: Schema.TaggedStruct<"RequestedBack", {}>;
  readonly RequestedClose: Schema.TaggedStruct<"RequestedClose", {}>;
  readonly Switched: Schema.TaggedStruct<"Switched", {
    readonly chainId: Schema.Number;
  }>;
}>;
export type WalletNetworksEvents = typeof WalletNetworksEvents.Type;

// named above: headless/plain
export interface For {
  readonly language?: Language;
  readonly system?: Device["system"];
}
export declare const accountOf: (state: State, options?: For) => ShownAccount | undefined;
export declare const walletsOf: (state: State, options?: For) => ReadonlyArray<ShownWallet>;
export declare const networksOf: (state: State, options?: For) => ReadonlyArray<ShownNetwork>;
export declare const screenOf: (state: State, wallet?: string, options?: For) => Screen;
export declare const networkScreenOf: (state: State, chainId?: number, options?: For) => NetworkScreen;
export declare const requestOf: (state: State, options?: For) => RequestScreen | undefined;

// named above: headless/request.def
export interface WalletRequestProps extends Speaks {}
export declare const WalletRequestProps: Schema.Codec<WalletRequestProps>;
export declare const WalletRequestEvents: UiSchema.TaggedEnum<{
  readonly Closed: Schema.TaggedStruct<"Closed", {}>;
}>;
export type WalletRequestEvents = typeof WalletRequestEvents.Type;

// named above: internal/account/view
export interface WalletAccountProps extends Look, Placed {}
export declare const WalletAccountProps: Schema.Codec<WalletAccountProps>;

// named above: internal/balances
declare const GetBalance_base: Query.Service<GetBalance, "@ethect/ui/GetBalance", Schema.Struct<{
  readonly address: Address.wireSchema;
  readonly chainId: Schema.Number;
}>, Schema.BigInt, typeof Unavailable>;
export declare class GetBalance extends GetBalance_base {
  static readonly layer: import("effect/Layer").Layer<GetBalance, never, Transport.Chains | Call.Reader>;
}

// named above: internal/button/view
export interface WalletButtonProps extends Look {
  readonly show?: ReadonlyArray<"avatar" | "name" | "balance" | "network">;
  readonly size?: "normal" | "small";
  readonly networkButton?: "icon" | "name" | false;
  readonly requests?: boolean;
  readonly initial?: Connection.State;
}
export declare const WalletButtonProps: Schema.Codec<WalletButtonProps, unknown>;

// named above: internal/capabilities
declare const GetCapabilities_base: Query.Service<GetCapabilities, "@ethect/ui/GetCapabilities", Schema.Struct<{
  readonly wallet: Schema.String;
  readonly address: Address.wireSchema;
  readonly chainId: Schema.Number;
}>, Schema.$Array<Schema.Literals<readonly ["atomic", "paymasterService", "auxiliaryFunds"]>>, typeof Unavailable>;
export declare class GetCapabilities extends GetCapabilities_base {
  static readonly layer: import("effect/Layer").Layer<GetCapabilities, never, Connection.Connection>;
}

// named above: internal/commands
declare const Pick_base: Command.Service<Pick, "@ethect/ui/Pick", {
  readonly wallet: string;
}, import("effect/ui/Component").NoopSchema, false, Schema.Never, never>;
export declare class Pick extends Pick_base {}
declare const Move_base: Command.Service<Move, "@ethect/ui/Move", {
  readonly chainId: number;
}, import("effect/ui/Component").NoopSchema, false, Schema.Never, never>;
export declare class Move extends Move_base {}
declare const Tell_base: Command.Service<Tell, "@ethect/ui/Tell", {
  readonly what: "disconnect" | "dismiss" | "handOver" | "leave" | "loadMore" | "openApp" | "openWallet" | "remind" | "settle";
}, import("effect/ui/Component").NoopSchema, false, Schema.Never, never>;
export declare class Tell extends Tell_base {}
declare const CopyCode_base: Command.Service<CopyCode, "@ethect/ui/CopyCode", {}, Schema.Boolean, false, Schema.Never, never>;
export declare class CopyCode extends CopyCode_base {}
export declare const commands: Layer.Layer<CopyCode | Move | Pick | Tell, never, WalletUi>;

// named above: internal/data
export interface Network {
  readonly id: number;
  readonly name: string;
  readonly icon?: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly explorer?: string;
  readonly isTest: boolean;
}
export declare const Network: Schema.Codec<Network>;
export declare const Shown: UiSchema.TaggedEnum<{
  readonly App: Schema.TaggedStruct<"App", {
    readonly link: Schema.String;
  }>;
  readonly Code: Schema.TaggedStruct<"Code", {
    readonly hasLink: Schema.Boolean;
  }>;
  readonly Window: Schema.TaggedStruct<"Window", {}>;
}>;
export type Shown = typeof Shown.Type;
export declare const Code: Schema.Struct<{
  readonly id: Schema.Number;
  readonly uri: Schema.Redacted<Schema.String>;
  readonly link: Schema.optionalKey<Schema.Redacted<Schema.String>>;
}>;
export type Code = typeof Code.Type;
export declare const Waiting: Schema.Struct<{
  readonly id: Schema.Number;
  readonly wallet: Schema.String;
  readonly for: Schema.Literals<readonly ["Connect", "Sign", "Send", "Switch", "Watch"]>;
  readonly shows: Schema.NullOr<UiSchema.TaggedEnum<{
    readonly App: Schema.TaggedStruct<"App", {
      readonly link: Schema.String;
    }>;
    readonly Code: Schema.TaggedStruct<"Code", {
      readonly hasLink: Schema.Boolean;
    }>;
    readonly Window: Schema.TaggedStruct<"Window", {}>;
  }>>;
}>;
export type Waiting = typeof Waiting.Type;
export declare const Failure: Schema.Struct<{
  readonly reason: Schema.Literals<readonly ["refused", "pending", "noAccount", "expired", "unreachable", "blocked", "unsupported", "notSetUp", "unknown"]>;
  readonly words: Schema.optionalKey<Schema.String>;
}>;
export type Failure = typeof Failure.Type;
export declare const Picked: Schema.Struct<{
  readonly wallet: Schema.String;
  readonly failure: Schema.NullOr<Schema.Struct<{
    readonly reason: Schema.Literals<readonly ["refused", "pending", "noAccount", "expired", "unreachable", "blocked", "unsupported", "notSetUp", "unknown"]>;
    readonly words: Schema.optionalKey<Schema.String>;
  }>>;
}>;
export type Picked = typeof Picked.Type;
export declare const MovingFailure: Schema.Struct<{
  readonly reason: Schema.Literals<readonly ["refused", "pending", "cannot", "unknown"]>;
}>;
export type MovingFailure = typeof MovingFailure.Type;
export declare const Moving: Schema.Struct<{
  readonly chainId: Schema.Number;
  readonly failure: Schema.NullOr<Schema.Struct<{
    readonly reason: Schema.Literals<readonly ["refused", "pending", "cannot", "unknown"]>;
  }>>;
}>;
export type Moving = typeof Moving.Type;
export interface Profile {
  readonly address: Address.Address;
  readonly name?: string;
  readonly picture?: string;
}
export declare const Profile: Schema.Codec<Profile, unknown>;
export declare const Capability: Schema.Literals<readonly ["atomic", "paymasterService", "auxiliaryFunds"]>;
export type Capability = typeof Capability.Type;
export interface State {
  readonly connection: Connection.State;
  readonly wallets: ReadonlyArray<Wallets.Info>;
  readonly more: "none" | "available" | "loading" | "failed";
  readonly networks: ReadonlyArray<Network>;
  readonly waiting: Waiting | null;
  readonly quiet: number | null;
  readonly picked: Picked | null;
  readonly moving: Moving | null;
  readonly profile: Profile | null;
}
export declare const State: Schema.Codec<State, unknown>;
export declare const start: (connection?: Connection.State) => State;
export declare const Panel: Schema.Literals<readonly ["wallets", "account", "networks"]>;
export type Panel = typeof Panel.Type;
export declare const Device: Schema.Struct<{
  readonly system: Schema.Literals<readonly ["ios", "android", "other"]>;
  readonly isNarrow: Schema.Boolean;
}>;
export type Device = typeof Device.Type;

// named above: internal/layer
export declare const bare: <R = never>({ profile }?: Pick<Options<R>, "profile">) => Layer.Layer<Services, never, Needs | R>;

// named above: internal/list/screen
export interface Screen extends Base {
  readonly _tag: "Wallets" | "AllWallets" | "NoWallet" | "Confirm" | "Blocked" | "Scan" | "App" | "Failed" | (string & {});
  readonly wallets: ReadonlyArray<ShownWallet>;
  readonly offers: ReadonlyArray<ShownWallet>;
  readonly wallet?: ShownWallet;
  readonly code?: WalletCodeProps;
  readonly failure?: Failure;
}

// named above: internal/list/view
export interface WalletListProps extends Look, Placed {}
export declare const WalletListProps: Schema.Codec<WalletListProps>;

// named above: internal/look/drawn
export declare const qr: (code: Redacted.Redacted<string>) => string;

// named above: internal/look/screen
export interface Action {
  readonly text: string;
  readonly isReady: boolean;
  readonly run: Effect.Effect<void, never, WalletUi>;
}
export interface Base {
  readonly title: string;
  readonly text?: string;
  readonly hint?: string;
  readonly action?: Action;
  readonly link?: WalletCodeProps;
}

// named above: internal/look/shown
export interface ShownNetwork {
  readonly id: number;
  readonly name: string;
  readonly icon?: string;
  readonly instead: string;
  readonly isTest: boolean;
  readonly isCurrent: boolean;
  readonly isUnsupported: boolean;
}
export interface ShownAccount {
  readonly address: Address.Address;
  readonly short: string;
  readonly name?: string;
  readonly picture?: string;
  readonly landscape: string;
  readonly wallet: {
    readonly id: string;
    readonly name: string;
    readonly icon?: string;
  };
  readonly network: ShownNetwork;
  readonly isUnsure: boolean;
  readonly hasOthers: boolean;
  readonly isHost: boolean;
  readonly explorer?: string;
}
export interface ShownBalance {
  readonly _tag: "Known" | "Reading" | "Unread" | (string & {});
  readonly text: string;
  readonly wei?: bigint;
}
export interface ShownWallet {
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
  readonly kind?: NonNullable<Wallets.Info["kind"]>;
  readonly tag?: {
    readonly _tag: Tag | (string & {});
    readonly text: string;
  };
  readonly showsId: boolean;
  readonly isPressed: boolean;
  readonly store?: string;
}

// named above: internal/look/wallets
export type Tag = "recent" | "extension" | "scan" | "app" | "passkey" | "waiting";

// named above: internal/networks/screen
export interface NetworkScreen extends Base {
  readonly _tag: "Networks" | "Confirm" | "Blocked" | "App" | "Failed" | (string & {});
  readonly networks: ReadonlyArray<ShownNetwork>;
  readonly network?: ShownNetwork;
  readonly failure?: MovingFailure;
}

// named above: internal/networks/view
export interface WalletNetworksProps extends Look, Placed {}
export declare const WalletNetworksProps: Schema.Codec<WalletNetworksProps>;

// named above: internal/phone
export declare const systemOf: ({ maxTouchPoints, userAgent }: Navigator) => Device["system"];

// named above: internal/props
export interface Theme {
  readonly colorScheme?: "light" | "dark" | "light dark";
  readonly accent?: string;
  readonly onAccent?: string;
  readonly surface?: string;
  readonly surfaceRaised?: string;
  readonly text?: string;
  readonly textQuiet?: string;
  readonly line?: string;
  readonly danger?: string;
  readonly success?: string;
  readonly focus?: string;
  readonly backdrop?: string;
  readonly radius?: string;
  readonly buttonRadius?: string;
  readonly iconRadius?: string;
  readonly borderWidth?: string;
  readonly shadow?: string;
  readonly space?: string;
  readonly buttonHeight?: string;
  readonly dialogWidth?: string;
  readonly qrSize?: string;
  readonly font?: string;
  readonly fontSize?: string;
  readonly fontWeight?: string;
  readonly duration?: string;
  readonly ease?: string;
}
export declare const Theme: Schema.Codec<Theme>;
export interface Speaks {
  readonly language?: Language$1;
}
export interface Look extends Speaks {
  readonly theme?: Theme;
  readonly mascot?: boolean;
}
export interface Placed {
  readonly titleId?: string;
  readonly canClose?: boolean;
  readonly canGoBack?: boolean;
}
export interface Inside extends Speaks {
  readonly inDialog?: boolean;
  readonly canGoBack?: boolean;
}

// named above: internal/reading
export interface Request extends Waiting {
  readonly for: Exclude<Waiting["for"], "Connect">;
}

// named above: internal/request/screen
export interface RequestScreen extends Base {
  readonly _tag: "Wait" | "Blocked" | "App" | (string & {});
  readonly for: Request["for"] | (string & {});
  readonly wallet: {
    readonly name: string;
    readonly icon?: string;
  };
}

// named above: internal/request/view
export interface WalletRequestProps extends Look {}
export declare const WalletRequestProps: Schema.Codec<WalletRequestProps>;

// named above: internal/service
export type Told =
{
  readonly _tag: "Open";
  readonly panel: Panel;
} |
{
  readonly _tag: "Close";
} |
{
  readonly _tag: "Leads";
  readonly leads: boolean;
};
declare const WalletUi_base: Context.ServiceClass<WalletUi, "@ethect/ui/WalletUi", {
  readonly connect: Effect.Effect<Connection.Connected, Signer.Rejected>;
  readonly open: (panel: Panel) => Effect.Effect<void>;
  readonly close: Effect.Effect<void>;
  readonly get: Effect.Effect<State>;
  readonly changes: Stream.Stream<State>;
  readonly code: Stream.Stream<Code | null>;
  readonly pick: (wallet: string) => Effect.Effect<void>;
  readonly leave: Effect.Effect<void>;
  readonly handOver: Effect.Effect<void>;
  readonly openApp: Effect.Effect<void>;
  readonly openWallet: Effect.Effect<void>;
  readonly dismiss: Effect.Effect<void>;
  readonly remind: Effect.Effect<void>;
  readonly move: (chainId: number) => Effect.Effect<void>;
  readonly settle: Effect.Effect<void>;
  readonly disconnect: Effect.Effect<void>;
  readonly loadMore: Effect.Effect<void>;
  readonly place: (element: Element, what: "Button" | "List" | "Request", open: Stream.Stream<Panel | null>) => Stream.Stream<Told>;
}>;
export declare class WalletUi extends WalletUi_base {}

// named above: internal/text/ar
export declare const ar: Required<Language>;

// named above: internal/text/de
export declare const de: Required<Language>;

// named above: internal/text/en
export declare const en: Required<Language>;

// named above: internal/text/fr
export declare const fr: Required<Language>;

// named above: internal/text/ja
export declare const ja: Required<Language>;

// named above: internal/text/language
export interface Language {
  readonly locale: string;
  readonly "button.connect"?: string;
  readonly "button.connecting"?: string;
  readonly "button.account"?: string;
  readonly "button.waiting"?: string;
  readonly "button.checking"?: string;
  readonly "selector.title"?: string;
  readonly "selector.recent"?: string;
  readonly "selector.extension"?: string;
  readonly "selector.scan"?: string;
  readonly "selector.app"?: string;
  readonly "selector.passkey"?: string;
  readonly "selector.waiting"?: string;
  readonly "selector.all"?: string;
  readonly "selector.search"?: string;
  readonly "selector.none"?: string;
  readonly "selector.unread"?: string;
  readonly "selector.empty"?: string;
  readonly "selector.new"?: string;
  readonly "nav.close"?: string;
  readonly "nav.back"?: string;
  readonly "nav.other"?: string;
  readonly "qr.title"?: string;
  readonly "qr.general"?: string;
  readonly "qr.explain"?: string;
  readonly "qr.other"?: string;
  readonly "qr.copy"?: string;
  readonly "qr.copied"?: string;
  readonly "qr.alt"?: string;
  readonly "screen.confirm"?: string;
  readonly "screen.window"?: string;
  readonly "screen.lookup"?: string;
  readonly "screen.passkey"?: string;
  readonly "screen.preparing"?: string;
  readonly "screen.open"?: string;
  readonly "screen.get"?: string;
  readonly "error.refused"?: string;
  readonly "error.pending"?: string;
  readonly "error.noAccount"?: string;
  readonly "error.expired"?: string;
  readonly "error.unreachable"?: string;
  readonly "error.blocked"?: string;
  readonly "error.unsupported"?: string;
  readonly "error.notSetUp"?: string;
  readonly "error.noAnswer"?: string;
  readonly "error.unknown"?: string;
  readonly "error.again"?: string;
  readonly "error.newCode"?: string;
  readonly "error.details"?: string;
  readonly "intro.title"?: string;
  readonly "intro.what"?: string;
  readonly "intro.passkey"?: string;
  readonly "account.title"?: string;
  readonly "account.copy"?: string;
  readonly "account.copied"?: string;
  readonly "account.network"?: string;
  readonly "account.balance"?: string;
  readonly "account.unread"?: string;
  readonly "account.wallet"?: string;
  readonly "account.can"?: string;
  readonly "account.atomic"?: string;
  readonly "account.paymasterService"?: string;
  readonly "account.auxiliaryFunds"?: string;
  readonly "account.several"?: string;
  readonly "account.explorer"?: string;
  readonly "account.change"?: string;
  readonly "account.leave"?: string;
  readonly "network.title"?: string;
  readonly "network.current"?: string;
  readonly "network.test"?: string;
  readonly "network.unsupported"?: string;
  readonly "network.unnamed"?: string;
  readonly "network.confirm"?: string;
  readonly "network.refused"?: string;
  readonly "network.cannot"?: string;
  readonly "network.unknown"?: string;
  readonly "network.other"?: string;
  readonly "request.sign"?: string;
  readonly "request.send"?: string;
  readonly "request.switch"?: string;
  readonly "request.watch"?: string;
  readonly "request.phone"?: string;
  readonly "status.connected"?: string;
  readonly "status.disconnected"?: string;
  readonly "status.network"?: string;
}

// named above: internal/unavailable
declare const Unavailable_base: Schema.Class<Unavailable, Schema.TaggedStruct<"WalletUiUnavailable", {
  readonly message: Schema.String;
}>, Cause.YieldableError>;
export declare class Unavailable extends Unavailable_base {}
