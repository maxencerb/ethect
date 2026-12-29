import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Balance, Capabilities, State } from "../data.ts";
import { type Look, look, type Placed, placed } from "../props.ts";

/** What `WalletAccount` is given. All of it can be left out. */
export interface WalletAccountProps extends Look, Placed {}
export const WalletAccountProps: Schema.Codec<WalletAccountProps> = Schema.Struct({
  ...look,
  ...placed,
});

/** What `WalletAccount` reports. */
export const WalletAccountEvents = UiSchema.TaggedEnum({
  /** The person wants another wallet: show `WalletList`. */
  RequestedWallets: {},
  /** The person wants another network: show `WalletNetworks`. */
  RequestedNetworks: {},
  /** There is no account any more: they disconnected, here or in the wallet. */
  Disconnected: {},
  /** The person asks to close it: `canClose` draws the button. */
  RequestedClose: {},
  /** The person asks for what was there before it: `canGoBack` draws the arrow. */
  RequestedBack: {},
});
export type WalletAccountEvents = typeof WalletAccountEvents.Type;

export const WalletAccountMessage = UiSchema.TaggedEnum({
  ChangedState: { state: State },
  ReadBalance: { balance: Balance },
  ReadCapabilities: { capabilities: Capabilities },
  ClickedCopyAddress: {},
  CopiedAddress: {},
  /** "Address copied" was there long enough. */
  PassedCopied: {},
  /** The dialog has had the time to close since the account left. */
  PassedLeft: {},
  ClickedNetwork: {},
  ClickedSwitchWallet: {},
  ClickedDisconnect: {},
  ClickedClose: {},
  ClickedBack: {},
});
export type WalletAccountMessage = typeof WalletAccountMessage.Type;

export const WalletAccountModel = Schema.Struct({
  state: State,
  /**
   * What was there as the account left, for a moment: the dialog closes with it, and is not empty as it
   * goes. In a page the account is gone at once.
   */
  left: Schema.NullOr(State),
  balance: Schema.NullOr(Balance),
  /** None until the wallet says it, and for one that does not. */
  capabilities: Schema.NullOr(Capabilities),
  isCopied: Schema.Boolean,
});

export const WalletAccountDef = Html.component({
  name: "WalletAccount",
  props: WalletAccountProps,
  model: WalletAccountModel,
  message: WalletAccountMessage,
  events: WalletAccountEvents,
  // after a way back in the history it starts again: what it showed is over
  restore: false,
});
