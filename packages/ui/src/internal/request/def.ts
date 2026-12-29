import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Device, State } from "../data.ts";
import { type Look, look } from "../props.ts";

/** What `WalletRequest` is given. All of it can be left out. */
export interface WalletRequestProps extends Look {}
export const WalletRequestProps: Schema.Codec<WalletRequestProps> = Schema.Struct(look);

/** What `WalletRequest` reports. */
export const WalletRequestEvents = UiSchema.TaggedEnum({
  /** The person closed it. The request still waits in the wallet. */
  Closed: {},
});
export type WalletRequestEvents = typeof WalletRequestEvents.Type;

export const WalletRequestMessage = UiSchema.TaggedEnum({
  ChangedState: { state: State },
  ChangedDevice: { device: Device },
  /** Of all that could say it on the page, whether this one does. */
  ChangedLead: { leads: Schema.Boolean },
  /** The wallet did not answer at once: it is worth saying. */
  PassedAtOnce: { id: Schema.Number },
  /** It was asked some seconds ago: the hint comes. */
  PassedLong: { id: Schema.Number },
  /** The link that opens the app of the wallet was followed. */
  FollowedLink: {},
  /** The window that the browser refused: this click opens it. */
  ClickedOpenWindow: {},
  ClickedClose: {},
});
export type WalletRequestMessage = typeof WalletRequestMessage.Type;

export const WalletRequestModel = Schema.Struct({
  state: State,
  device: Device,
  /** This one says what waits, and no other one of the page. */
  leads: Schema.Boolean,
  /** The request that did not get its answer at once, by its `id`. */
  late: Schema.NullOr(Schema.Number),
  /** The request that was asked some seconds ago, by its `id`. */
  long: Schema.NullOr(Schema.Number),
});

export const WalletRequestDef = Html.component({
  name: "WalletRequest",
  props: WalletRequestProps,
  model: WalletRequestModel,
  message: WalletRequestMessage,
  events: WalletRequestEvents,
  // after a way back in the history it starts again: what it showed is over
  restore: false,
});
