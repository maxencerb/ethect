import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Address } from "@ethect/core";
import { Device, State } from "../data.ts";
import { type Look, look, type Placed, placed } from "../props.ts";

/** What `WalletList` is given. All of it can be left out. */
export interface WalletListProps extends Look, Placed {}
export const WalletListProps: Schema.Codec<WalletListProps> = Schema.Struct({ ...look, ...placed });

/** What `WalletList` reports. */
export const WalletListEvents = UiSchema.TaggedEnum({
  /** The wallet that was picked said yes. */
  Connected: {
    wallet: Schema.String,
    /** The active one first. */
    accounts: Schema.NonEmptyArray(Address.wireSchema),
    chainId: Schema.Number,
  },
  /** The person asks to close it: `canClose` draws the button. */
  RequestedClose: {},
  /** The person asks for what was there before the list: `canGoBack` draws the arrow. */
  RequestedBack: {},
});
export type WalletListEvents = typeof WalletListEvents.Type;

/** What the list shows. */
export const Step = UiSchema.TaggedEnum({
  /** The first ones, large, and the ways to the rest. */
  Wallets: {},
  /** All of them, one under the other, with a search. */
  AllWallets: {},
  /** What a wallet is, and which to get. */
  NoWallet: {},
  /** One wallet: it is asked, or it said why not. */
  Wallet: { id: Schema.String },
});
export type Step = typeof Step.Type;

export const WalletListMessage = UiSchema.TaggedEnum({
  ChangedState: { state: State },
  ChangedDevice: { device: Device },
  /** Its row, or its place in the grid. */
  ClickedWallet: { id: Schema.String },
  ClickedAllWallets: {},
  ClickedNoWallet: {},
  UpdatedSearch: { search: Schema.String },
  /** The rest of the wallets could not be loaded: again. */
  ClickedLoadAgain: {},
  /** The arrow, or "Choose another wallet": to the list, and from the list to what was before it. */
  ClickedBack: {},
  ClickedClose: {},
  /** A program asks for the list, which is there: its title takes the focus. */
  RequestedFocus: {},
  /** After an answer: the same wallet again, or another code. */
  ClickedAgain: {},
  /** The window that the browser refused: this click opens it. */
  ClickedOpenWindow: {},
  /** The link that opens the app of the wallet was followed. */
  FollowedLink: {},
  ClickedCopyLink: {},
  CopiedLink: {},
  /** "Link copied" was there long enough. */
  PassedCopied: {},
  /** The wallet did not answer at once: its screen comes. */
  PassedAtOnce: {},
  /** It was asked some seconds ago: the hint comes. */
  PassedLong: {},
});
export type WalletListMessage = typeof WalletListMessage.Type;

export const WalletListModel = Schema.Struct({
  state: State,
  device: Device,
  step: Step,
  /** What the arrow of a wallet's screen goes back to. */
  from: Schema.Literals(["Wallets", "AllWallets", "NoWallet"]),
  /** The last step was a way back: it comes from the other side. */
  isBack: Schema.Boolean,
  search: Schema.String,
  /**
   * The wallets by their `id`, in the order they are drawn in: the last one they used first. One
   * that shows up later comes after those that are there, so that nothing moves under a finger.
   */
  order: Schema.Array(Schema.String),
  /** The wallet whose row was just pressed. Its screen comes in a moment, unless it answers first. */
  pressed: Schema.NullOr(Schema.String),
  /** It was asked some seconds ago. */
  isLong: Schema.Boolean,
  isCopied: Schema.Boolean,
});

export const WalletListDef = Html.component({
  name: "WalletList",
  props: WalletListProps,
  model: WalletListModel,
  message: WalletListMessage,
  events: WalletListEvents,
  // after a way back in the history it starts again: what it showed is over
  restore: false,
});
