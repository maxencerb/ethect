import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Address, Connection } from "@ethect/core";
import { balanceArgs, GetBalance } from "../internal/balances.ts";
import { Device, Panel, State } from "../internal/data.ts";
import { type Speaks, speaks } from "../internal/props.ts";
import { InButton, Panels } from "../internal/panels.ts";

/** What it is given. All of it can be left out. */
export interface WalletButtonProps extends Speaks {
  /** Whether it reads the balance. Default: `false`. */
  readonly balance?: boolean;
  /** The connection to draw first, before the browser knows better: see `Connection.fromCookie`. */
  readonly initial?: Connection.State;
}
export const WalletButtonProps: Schema.Codec<WalletButtonProps, unknown> = Schema.Struct({
  ...speaks,
  balance: Schema.optionalKey(Schema.Boolean),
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
  /** A program, Escape, a press outside or a swipe asks to close, or a panel that is over. */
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
  /** The button of the network opened it: the focus goes back there. */
  isByNetwork: Schema.Boolean,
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
      args: ({ model, props }) => (props.balance === true ? balanceArgs(model.state) : undefined),
      // that of another account, or of another network, is not shown while this one is read
      dropPrevious: true,
    },
  },
  shares: {
    key: Panels,
    value: ({ model }) => ({ canGoBack: model.from !== null }),
    schema: InButton,
    receives: ["RequestedClose", "RequestedBack", "RequestedPanel"],
  },
  // after a way back in the history it starts again: what it showed is over
  restore: false,
});
