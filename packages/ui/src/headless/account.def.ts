import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { balanceArgs, GetBalance } from "../internal/balances.ts";
import { capabilitiesArgs, GetCapabilities } from "../internal/capabilities.ts";
import { State } from "../internal/data.ts";
import { type Inside, inside } from "../internal/props.ts";
import { inButton } from "../internal/panels.ts";

/** What `WalletAccount` is given. All of it can be left out. */
export interface WalletAccountProps extends Inside {}
export const WalletAccountProps: Schema.Codec<WalletAccountProps> = Schema.Struct(inside);

/** What `WalletAccount` reports. */
export const WalletAccountEvents = UiSchema.TaggedEnum({
  /** The person wants another wallet: show `WalletList`. */
  RequestedWallets: {},
  /** The person wants another network: show `WalletNetworks`. */
  RequestedNetworks: {},
  /** There is no account any more: they disconnected, here or in the wallet. */
  Disconnected: {},
  /** The person asks to close it: a press on `close`. */
  RequestedClose: {},
  /** The person asks for what was there before it: a press on `back`. */
  RequestedBack: {},
});
export type WalletAccountEvents = typeof WalletAccountEvents.Type;

export const WalletAccountMessage = UiSchema.TaggedEnum({
  ChangedState: { state: State },
  ClickedCopyAddress: {},
  CopiedAddress: {},
  /** "Address copied" was there long enough. */
  PassedCopied: {},
  /** The dialog has had the time to close since the account left. */
  PassedLeft: {},
  ClickedNetwork: {},
  ClickedSwitchWallet: {},
  ClickedDisconnect: {},
  /** The arrow, to what was there before the panel. */
  ClickedBack: {},
  ClickedClose: {},
});
export type WalletAccountMessage = typeof WalletAccountMessage.Type;

export const WalletAccountModel = Schema.Struct({
  state: State,
  /**
   * What was there as the account left, for a moment: the dialog closes with it, and is not empty as it
   * goes. In a page the account is gone at once.
   */
  left: Schema.NullOr(State),
  isCopied: Schema.Boolean,
});

export const WalletAccountDef = Html.component({
  name: "WalletAccount",
  props: WalletAccountProps,
  model: WalletAccountModel,
  message: WalletAccountMessage,
  events: WalletAccountEvents,
  reads: inButton,
  queries: {
    // what is of another account, or of another network, is not shown while this one's is read
    balance: {
      query: GetBalance,
      args: ({ model }) => balanceArgs(model.left ?? model.state),
      dropPrevious: true,
    },
    capabilities: {
      query: GetCapabilities,
      args: ({ model }) => capabilitiesArgs(model.left ?? model.state),
      dropPrevious: true,
    },
  },
  // after a way back in the history it starts again: what it showed is over
  restore: false,
});
