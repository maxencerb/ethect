import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Device, State } from "../data.ts";
import { type Look, look, type Placed, placed } from "../props.ts";

/** What `WalletNetworks` is given. All of it can be left out. */
export interface WalletNetworksProps extends Look, Placed {}
export const WalletNetworksProps: Schema.Codec<WalletNetworksProps> = Schema.Struct({
  ...look,
  ...placed,
});

/** What `WalletNetworks` reports. */
export const WalletNetworksEvents = UiSchema.TaggedEnum({
  /** The wallet is on the network that was picked. */
  Switched: { chainId: Schema.Number },
  /** The person asks to close it: `canClose` draws the button. */
  RequestedClose: {},
  /** The person asks for what was there before it: `canGoBack` draws the arrow. */
  RequestedBack: {},
});
export type WalletNetworksEvents = typeof WalletNetworksEvents.Type;

export const WalletNetworksMessage = UiSchema.TaggedEnum({
  ChangedState: { state: State },
  ChangedDevice: { device: Device },
  ClickedNetwork: { chainId: Schema.Number },
  /** After an answer: the same network again. */
  ClickedAgain: {},
  /** The arrow, or "Choose another network": to the networks, and from them to what was before. */
  ClickedBack: {},
  ClickedClose: {},
  /** The link that opens the app of the wallet was followed. */
  FollowedLink: {},
  /** The window that the browser refused: this click opens it. */
  ClickedOpenWindow: {},
});
export type WalletNetworksMessage = typeof WalletNetworksMessage.Type;

export const WalletNetworksModel = Schema.Struct({
  state: State,
  device: Device,
  /** The network whose screen is shown. None for the list of them. */
  picked: Schema.NullOr(Schema.Number),
  /** The last step was a way back: it comes from the other side. */
  isBack: Schema.Boolean,
});

export const WalletNetworksDef = Html.component({
  name: "WalletNetworks",
  props: WalletNetworksProps,
  model: WalletNetworksModel,
  message: WalletNetworksMessage,
  events: WalletNetworksEvents,
  // after a way back in the history it starts again: what it showed is over
  restore: false,
});
