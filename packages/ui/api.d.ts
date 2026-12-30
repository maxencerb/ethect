// What @ethect/ui exports. Written by `vp run api`.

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
export declare const layer: <R = never>(options?: Options<R>) => Layer.Layer<WalletUi | GetBalance | GetCapabilities, never, Needs | R>;
export declare const element: <R = never>(options?: ElementOptions<R>) => Layer.Layer<WalletUi | GetBalance | GetCapabilities | Query.Cache, never, Needs | R>;
export declare const connect: Effect.Effect<Connection.Connected, Signer.Rejected, WalletUi>;
export declare const open: (panel: Panel) => Effect.Effect<void, never, WalletUi>;
export declare const close: Effect.Effect<void, never, WalletUi>;
export declare const changes: Stream.Stream<State, never, WalletUi>;
export declare const ens: (address: Address.Address) => Effect.Effect<{
  readonly name?: string;
  readonly picture?: string;
}, Ens.Error | Transport.Error, Ens.Ens>;
export { Capability, Code, Device, Failure, GetBalance, GetCapabilities, Moving, Network, Panel, Picked, Profile, Shown, State, type Told, Unavailable, Waiting, WalletUi };

// @ethect/ui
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
export declare const WalletAccount: Component.Component<"WalletAccount", WalletAccountProps, {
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
  readonly _tag: "Disconnected";
} | {
  readonly _tag: "RequestedBack";
} | {
  readonly _tag: "RequestedClose";
} | {
  readonly _tag: "RequestedNetworks";
} | {
  readonly _tag: "RequestedWallets";
}, GetBalance | GetCapabilities | WalletUi, import("effect/ui/html/Html").Elements, {
  readonly balance: Component.QueryOne<typeof GetBalance>;
  readonly capabilities: Component.QueryOne<typeof GetCapabilities>;
}, never>;
export { WalletAccountEvents, WalletAccountProps };

// named above: WalletButton
export declare const WalletButton: Component.Component<"WalletButton", WalletButtonProps, {
  readonly state: State;
  readonly device: {
    readonly system: "android" | "ios" | "other";
    readonly isNarrow: boolean;
  };
  readonly panel: "account" | "networks" | "wallets" | null;
  readonly before: "account" | "networks" | "wallets" | null;
  readonly from: "account" | "networks" | "wallets" | null;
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
  readonly _tag: "Disconnected";
} | {
  readonly _tag: "Connected";
  readonly wallet: string;
  readonly accounts: readonly [import("@ethect/core/Address").Address, ...import("@ethect/core/Address").Address[]];
  readonly chainId: number;
} | {
  readonly _tag: "SwitchedNetwork";
  readonly chainId: number;
}, GetBalance | GetCapabilities | WalletUi, import("effect/ui/html/Html").Elements, {
  readonly balance: Component.QueryOne<typeof GetBalance>;
}, never>;
export { WalletButtonEvents, WalletButtonProps };

// named above: WalletList
export declare const WalletList: Component.Component<"WalletList", WalletListProps, {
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
  readonly _tag: "ClickedOpenWindow";
} | {
  readonly _tag: "CopiedLink";
} | {
  readonly _tag: "FollowedLink";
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
export declare const WalletNetworks: Component.Component<"WalletNetworks", WalletNetworksProps, {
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
  readonly _tag: "ClickedOpenWindow";
} | {
  readonly _tag: "FollowedLink";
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
export declare const WalletRequest: Component.Component<"WalletRequest", WalletRequestProps, {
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
  readonly _tag: "ClickedOpenWindow";
} | {
  readonly _tag: "FollowedLink";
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
}, {
  readonly _tag: "Closed";
}, WalletUi, import("effect/ui/html/Html").Elements, {}, never>;
export { WalletRequestEvents, WalletRequestProps };

// named above: internal/account/def
export interface WalletAccountProps extends Look, Placed {}
export declare const WalletAccountProps: Schema.Codec<WalletAccountProps>;
export declare const WalletAccountEvents: UiSchema.TaggedEnum<{
  readonly Disconnected: Schema.TaggedStruct<"Disconnected", {}>;
  readonly RequestedBack: Schema.TaggedStruct<"RequestedBack", {}>;
  readonly RequestedClose: Schema.TaggedStruct<"RequestedClose", {}>;
  readonly RequestedNetworks: Schema.TaggedStruct<"RequestedNetworks", {}>;
  readonly RequestedWallets: Schema.TaggedStruct<"RequestedWallets", {}>;
}>;
export type WalletAccountEvents = typeof WalletAccountEvents.Type;

// named above: internal/balances
declare const GetBalance_base: Query.Service<GetBalance, "@ethect/ui/GetBalance", Schema.Struct<{
  readonly address: Address.wireSchema;
  readonly chainId: Schema.Number;
}>, Schema.BigInt, typeof Unavailable>;
export declare class GetBalance extends GetBalance_base {
  static readonly layer: import("effect/Layer").Layer<GetBalance, never, Transport.Chains | Call.Reader>;
}

// named above: internal/button/def
export interface WalletButtonProps extends Look {
  readonly show?: ReadonlyArray<"avatar" | "name" | "balance" | "network">;
  readonly size?: "normal" | "small";
  readonly networkButton?: "icon" | "name" | false;
  readonly requests?: boolean;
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

// named above: internal/capabilities
declare const GetCapabilities_base: Query.Service<GetCapabilities, "@ethect/ui/GetCapabilities", Schema.Struct<{
  readonly wallet: Schema.String;
  readonly address: Address.wireSchema;
  readonly chainId: Schema.Number;
}>, Schema.$Array<Schema.Literals<readonly ["atomic", "paymasterService", "auxiliaryFunds"]>>, typeof Unavailable>;
export declare class GetCapabilities extends GetCapabilities_base {
  static readonly layer: import("effect/Layer").Layer<GetCapabilities, never, Connection.Connection>;
}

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
export declare const Moving: Schema.Struct<{
  readonly chainId: Schema.Number;
  readonly failure: Schema.NullOr<Schema.Literals<readonly ["refused", "pending", "cannot", "unknown"]>>;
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
export declare const Panel: Schema.Literals<readonly ["wallets", "account", "networks"]>;
export type Panel = typeof Panel.Type;
export declare const Device: Schema.Struct<{
  readonly system: Schema.Literals<readonly ["ios", "android", "other"]>;
  readonly isNarrow: Schema.Boolean;
}>;
export type Device = typeof Device.Type;

// named above: internal/list/def
export interface WalletListProps extends Look, Placed {}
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

// named above: internal/networks/def
export interface WalletNetworksProps extends Look, Placed {}
export declare const WalletNetworksProps: Schema.Codec<WalletNetworksProps>;
export declare const WalletNetworksEvents: UiSchema.TaggedEnum<{
  readonly RequestedBack: Schema.TaggedStruct<"RequestedBack", {}>;
  readonly RequestedClose: Schema.TaggedStruct<"RequestedClose", {}>;
  readonly Switched: Schema.TaggedStruct<"Switched", {
    readonly chainId: Schema.Number;
  }>;
}>;
export type WalletNetworksEvents = typeof WalletNetworksEvents.Type;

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
export interface Look {
  readonly language?: Language$1;
  readonly theme?: Theme;
  readonly mascot?: boolean;
}
export interface Placed {
  readonly titleId?: string;
  readonly canClose?: boolean;
  readonly canGoBack?: boolean;
}

// named above: internal/request/def
export interface WalletRequestProps extends Look {}
export declare const WalletRequestProps: Schema.Codec<WalletRequestProps>;
export declare const WalletRequestEvents: UiSchema.TaggedEnum<{
  readonly Closed: Schema.TaggedStruct<"Closed", {}>;
}>;
export type WalletRequestEvents = typeof WalletRequestEvents.Type;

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
  readonly openWindow: Effect.Effect<void>;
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
export declare const ar: Language;

// named above: internal/text/de
export declare const de: Language;

// named above: internal/text/en
export declare const en: Language;

// named above: internal/text/fr
export declare const fr: Language;

// named above: internal/text/ja
export declare const ja: Language;

// named above: internal/text/language
export interface Language {
  readonly locale: string;
  readonly "button.connect": string;
  readonly "button.connecting": string;
  readonly "button.account": string;
  readonly "button.waiting": string;
  readonly "button.checking": string;
  readonly "selector.title": string;
  readonly "selector.recent": string;
  readonly "selector.extension": string;
  readonly "selector.scan": string;
  readonly "selector.app": string;
  readonly "selector.passkey": string;
  readonly "selector.waiting": string;
  readonly "selector.all": string;
  readonly "selector.search": string;
  readonly "selector.none": string;
  readonly "selector.unread": string;
  readonly "selector.empty": string;
  readonly "selector.new": string;
  readonly "nav.close": string;
  readonly "nav.back": string;
  readonly "nav.other": string;
  readonly "qr.title": string;
  readonly "qr.general": string;
  readonly "qr.explain": string;
  readonly "qr.other": string;
  readonly "qr.copy": string;
  readonly "qr.copied": string;
  readonly "qr.alt": string;
  readonly "screen.confirm": string;
  readonly "screen.window": string;
  readonly "screen.lookup": string;
  readonly "screen.passkey": string;
  readonly "screen.preparing": string;
  readonly "screen.open": string;
  readonly "screen.get": string;
  readonly "error.refused": string;
  readonly "error.pending": string;
  readonly "error.noAccount": string;
  readonly "error.expired": string;
  readonly "error.unreachable": string;
  readonly "error.blocked": string;
  readonly "error.unsupported": string;
  readonly "error.notSetUp": string;
  readonly "error.noAnswer": string;
  readonly "error.unknown": string;
  readonly "error.again": string;
  readonly "error.newCode": string;
  readonly "error.details": string;
  readonly "intro.title": string;
  readonly "intro.what": string;
  readonly "intro.passkey": string;
  readonly "account.title": string;
  readonly "account.copy": string;
  readonly "account.copied": string;
  readonly "account.network": string;
  readonly "account.balance": string;
  readonly "account.unread": string;
  readonly "account.wallet": string;
  readonly "account.can": string;
  readonly "account.atomic": string;
  readonly "account.paymasterService": string;
  readonly "account.auxiliaryFunds": string;
  readonly "account.several": string;
  readonly "account.explorer": string;
  readonly "account.change": string;
  readonly "account.leave": string;
  readonly "network.title": string;
  readonly "network.current": string;
  readonly "network.test": string;
  readonly "network.unsupported": string;
  readonly "network.unnamed": string;
  readonly "network.confirm": string;
  readonly "network.refused": string;
  readonly "network.cannot": string;
  readonly "network.unknown": string;
  readonly "network.other": string;
  readonly "request.sign": string;
  readonly "request.send": string;
  readonly "request.switch": string;
  readonly "request.watch": string;
  readonly "request.phone": string;
  readonly "status.connected": string;
  readonly "status.disconnected": string;
  readonly "status.network": string;
}

// named above: internal/unavailable
declare const Unavailable_base: Schema.Class<Unavailable, Schema.TaggedStruct<"WalletUiUnavailable", {
  readonly message: Schema.String;
}>, Cause.YieldableError>;
export declare class Unavailable extends Unavailable_base {}
