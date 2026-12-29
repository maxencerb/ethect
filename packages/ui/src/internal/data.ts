/**
 * What the components show, as plain data: it is in their Models, in the log of effect/ui, and in
 * the tests of an app.
 */
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Address, Connection, Wallets } from "@ethect/core";

/** A network of the app: a chain that `Transport.chains` was given. */
export interface Network {
  readonly id: number;
  readonly name: string;
  readonly icon?: string;
  /** Of the currency that pays for gas, for the balance. */
  readonly symbol: string;
  readonly decimals: number;
  /** The address of its first explorer, with no slash at the end. */
  readonly explorer?: string;
  readonly isTest: boolean;
}
export const Network: Schema.Codec<Network> = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  icon: Schema.optionalKey(Schema.String),
  symbol: Schema.String,
  decimals: Schema.Number,
  explorer: Schema.optionalKey(Schema.String),
  isTest: Schema.Boolean,
});

/**
 * `Wallets.Shown`, without what it does, which `openWindow` and `leave` of the service do, and without
 * what nobody may write down: there is a key in the text of a code, see `Code`.
 */
export const Shown = UiSchema.TaggedEnum({
  /** `hasLink`: the code opens the app of the wallet too, on the phone that shows this page. */
  Code: { hasLink: Schema.Boolean },
  Window: {},
  /** The link names a request, and there is no key in it. */
  App: { link: Schema.String },
});
export type Shown = typeof Shown.Type;

/**
 * What a code says, and the link that opens the app of the wallet on it. There is a key in both. A
 * server writes no state that has a secret, and the browser then draws the page anew: they are in no
 * state but that of what draws them.
 */
export const Code = Schema.Struct({
  /** The request that it is for, as `Waiting` has it. */
  id: Schema.Number,
  uri: Schema.Redacted(Schema.String),
  link: Schema.optionalKey(Schema.Redacted(Schema.String)),
});
export type Code = typeof Code.Type;

/** `Connection.Waiting`, as data. */
export const Waiting = Schema.Struct({
  id: Schema.Number,
  wallet: Schema.String,
  for: Schema.Literals(["Connect", "Sign", "Send", "Switch", "Watch"]),
  shows: Schema.NullOr(Shown),
});
export type Waiting = typeof Waiting.Type;

/** Why a wallet is not connected. */
export const Failure = Schema.Struct({
  /**
   * ```text
   * "refused"       they said no, or the window of the wallet closed
   * "pending"       the wallet still shows an older request
   * "noAccount"     the wallet gave no account
   * "expired"       nobody approved the code in time
   * "unreachable"   they are offline, or the relay is
   * "blocked"       the browser refused the window of the wallet, and nobody opened it
   * "unsupported"   the wallet has none of the networks of the app
   * "notSetUp"      the app is not registered with WalletConnect: a mistake of its developer
   * "unknown"       anything else
   * ```
   */
  reason: Schema.Literals([
    "refused",
    "pending",
    "noAccount",
    "expired",
    "unreachable",
    "blocked",
    "unsupported",
    "notSetUp",
    "unknown",
  ]),
  /** What the wallet said, for `"unknown"` alone: in its own words, and in any language. */
  words: Schema.optionalKey(Schema.String),
});
export type Failure = typeof Failure.Type;

/** The wallet that was picked in the list. It is being asked for as long as it has no failure. */
export const Picked = Schema.Struct({
  wallet: Schema.String,
  failure: Schema.NullOr(Failure),
});
export type Picked = typeof Picked.Type;

/** The network that was picked. The wallet is asked to go there for as long as it has no failure. */
export const Moving = Schema.Struct({
  chainId: Schema.Number,
  /**
   * ```text
   * "refused"   they said no
   * "pending"   the wallet still shows an older request, to answer first
   * "cannot"    the wallet does not know the network, and does not take it
   * "unknown"   anything else
   * ```
   */
  failure: Schema.NullOr(Schema.Literals(["refused", "pending", "cannot", "unknown"])),
});
export type Moving = typeof Moving.Type;

/** What an account is called and how it looks, where somebody says so: its ENS name, or a server. */
export interface Profile {
  readonly address: Address.Address;
  readonly name?: string;
  /** The address of a picture. A landscape is drawn from the account when there is none. */
  readonly picture?: string;
}
export const Profile: Schema.Codec<Profile, unknown> = Schema.Struct({
  address: Address.wireSchema,
  name: Schema.optionalKey(Schema.String),
  picture: Schema.optionalKey(Schema.String),
});

/** What an account has on a chain, of the currency that pays for gas. */
export interface Balance {
  readonly address: Address.Address;
  readonly chainId: number;
  /** None when it cannot be read. */
  readonly wei: bigint | null;
}
export const Balance: Schema.Codec<Balance, unknown> = Schema.Struct({
  address: Address.wireSchema,
  chainId: Schema.Number,
  wei: Schema.NullOr(Schema.BigInt),
});

/**
 * What a wallet can do that its person gets something from, by the names of EIP-5792:
 *
 * ```text
 * "atomic"             one approval for several steps. The wallet may upgrade the account first
 * "paymasterService"   a site can pay the network fees
 * "auxiliaryFunds"     it pays with more than the account has, such as the balance of an exchange
 * ```
 */
export const Capability = Schema.Literals(["atomic", "paymasterService", "auxiliaryFunds"]);
export type Capability = typeof Capability.Type;

/** What the wallet can do for an account on a network. It is not said what it cannot. */
export interface Capabilities {
  readonly address: Address.Address;
  readonly chainId: number;
  readonly can: ReadonlyArray<Capability>;
}
export const Capabilities: Schema.Codec<Capabilities, unknown> = Schema.Struct({
  address: Address.wireSchema,
  chainId: Schema.Number,
  can: Schema.Array(Capability),
});

/**
 * All that the components show, but for the balance and what the wallet can do: they are only read
 * while somebody sees them.
 */
export interface State {
  readonly connection: Connection.State;
  /** The wallets of the app, in its order. */
  readonly wallets: ReadonlyArray<Wallets.Info>;
  /**
   * The wallets that the list does not have yet: `Wallets.more` loads them once somebody asks for
   * all wallets. `"none"` when the list is whole.
   */
  readonly more: "none" | "available" | "loading" | "failed";
  /** The networks of the app, in its order. */
  readonly networks: ReadonlyArray<Network>;
  /** What waits for the person in their wallet. */
  readonly waiting: Waiting | null;
  /**
   * The request that the mark on the button alone tells of, by its `id`: the person closed what said
   * it, or it is a network that they picked in the panel of the networks, which says it itself.
   */
  readonly quiet: number | null;
  readonly picked: Picked | null;
  readonly moving: Moving | null;
  /** Of the active account, once it is known. */
  readonly profile: Profile | null;
}
export const State: Schema.Codec<State, unknown> = Schema.Struct({
  connection: Connection.State,
  wallets: Schema.Array(Wallets.Info),
  more: Schema.Literals(["none", "available", "loading", "failed"]),
  networks: Schema.Array(Network),
  waiting: Schema.NullOr(Waiting),
  quiet: Schema.NullOr(Schema.Number),
  picked: Schema.NullOr(Picked),
  moving: Schema.NullOr(Moving),
  profile: Schema.NullOr(Profile),
});

/** Before anything is known: on a server, and until the browser runs the page. */
export const start = (connection: Connection.State = { _tag: "Disconnected" }): State => ({
  connection,
  wallets: [],
  more: "none",
  networks: [],
  waiting: null,
  quiet: null,
  picked: null,
  moving: null,
  profile: null,
});

/** What the button opens. */
export const Panel = Schema.Literals(["wallets", "account", "networks"]);
export type Panel = typeof Panel.Type;

/** The browser that draws. */
export const Device = Schema.Struct({
  /** Where the apps of wallets are: on a phone or a tablet, a link opens them. */
  system: Schema.Literals(["ios", "android", "other"]),
  /** Up to 580 px wide: a sheet, in place of a dialog. */
  isNarrow: Schema.Boolean,
});
export type Device = typeof Device.Type;

/** What a server draws for, and what the first drawing of a browser has to be the same as. */
export const anyDevice: Device = { system: "other", isNarrow: false };
