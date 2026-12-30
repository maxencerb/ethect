import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Address, Connection } from "@ethect/core";
import { balanceArgs, GetBalance } from "../balances.ts";
import { Device, Panel, State } from "../data.ts";
import { type Look, look } from "../props.ts";

/** What `WalletButton` is given. All of it can be left out. */
export interface WalletButtonProps extends Look {
  /**
   * What the button shows of the account. Default: `["avatar", "name"]`. The avatar alone makes a
   * small square. With none, no button is drawn: the panels are there for `WalletUi.connect` and
   * `WalletUi.open`, and for a button of your own.
   */
  readonly show?: ReadonlyArray<"avatar" | "name" | "balance" | "network">;
  readonly size?: "normal" | "small";
  /**
   * The button of the network, beside the other one: its icon alone, or its icon and its name.
   * Default: `"icon"`. With `false` there is none: the panel of the account changes the network too.
   * It is there once a wallet is connected, when the app has several networks, or when the wallet is on
   * another one. A server does not know the networks: with `initial`, say which button it is, even the
   * default, and the first HTML has it.
   */
  readonly networkButton?: "icon" | "name" | false;
  /** Whether it shows what waits in the wallet, as `WalletRequest` does. Default: `true`. */
  readonly requests?: boolean;
  /**
   * The connection to draw first, before the browser knows better: `Connection.fromCookie` reads it
   * from a request. A server then sends the account in its HTML.
   */
  readonly initial?: Connection.State;
}
export const WalletButtonProps: Schema.Codec<WalletButtonProps, unknown> = Schema.Struct({
  ...look,
  show: Schema.optionalKey(Schema.Array(Schema.Literals(["avatar", "name", "balance", "network"]))),
  size: Schema.optionalKey(Schema.Literals(["normal", "small"])),
  networkButton: Schema.optionalKey(Schema.Literals(["icon", "name", false])),
  requests: Schema.optionalKey(Schema.Boolean),
  initial: Schema.optionalKey(Connection.State),
});

/** What `WalletButton` reports. */
export const WalletButtonEvents = UiSchema.TaggedEnum({
  /**
   * There is an account: they connected, or the wallet of the last visit is back. It comes again when
   * the wallet gives other accounts: `accounts[0]` is the one in use.
   */
  Connected: {
    wallet: Schema.String,
    /** The active one first. */
    accounts: Schema.NonEmptyArray(Address.wireSchema),
    chainId: Schema.Number,
  },
  /** There is none any more. */
  Disconnected: {},
  /** The wallet is on another network. */
  SwitchedNetwork: { chainId: Schema.Number },
});
export type WalletButtonEvents = typeof WalletButtonEvents.Type;

export const WalletButtonMessage = UiSchema.TaggedEnum({
  ChangedState: { state: State },
  ChangedDevice: { device: Device },
  /** The button: it opens the list, the account, or what waits. Which one depends on the state. */
  ClickedButton: {},
  ClickedNetwork: {},
  /** A program asks for a panel. */
  RequestedOpen: { panel: Panel },
  /** A program, Escape, a press outside, a swipe or the cross asks to close. */
  RequestedClose: {},
  /** A panel asks for another one, with a way back. */
  RequestedPanel: { panel: Panel },
  /** The arrow of a panel that was opened from another one. */
  RequestedBack: {},
  /** The panel is gone, and so is its transition. */
  SettledPanel: {},
});
export type WalletButtonMessage = typeof WalletButtonMessage.Type;

export const WalletButtonModel = Schema.Struct({
  state: State,
  device: Device,
  panel: Schema.NullOr(Panel),
  /**
   * The panel that was there before this one. With none open it is the one that goes away, and it is
   * drawn until its transition is over: `from` and `opened` stay with it.
   */
  before: Schema.NullOr(Panel),
  /** The panel that opened this one: its arrow goes back there. */
  from: Schema.NullOr(Panel),
  /** Goes up each time a panel opens: a part of its key, so that it starts anew. */
  opened: Schema.Number,
  /** What a screen reader is told, once it happened. */
  status: Schema.String,
});

export const WalletButtonDef = Html.component({
  name: "WalletButton",
  props: WalletButtonProps,
  model: WalletButtonModel,
  message: WalletButtonMessage,
  events: WalletButtonEvents,
  queries: {
    balance: {
      query: GetBalance,
      args: ({ model, props }) =>
        props.show?.includes("balance") ? balanceArgs(model.state) : undefined,
      // that of another account, or of another network, is not shown while this one is read
      dropPrevious: true,
    },
  },
  // after a way back in the history it starts again: what it showed is over
  restore: false,
});
