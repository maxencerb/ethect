/** What the components follow: the service, the screen, and the time. */
import { type Duration, Effect, Schema, Stream } from "effect";
import { Mount, Subscription } from "effect/ui";
import { HtmlSubscription } from "effect/ui/html";
import { type Code, type Device, Panel, type State } from "./data.ts";
import { systemOf } from "./phone.ts";
import { WalletUi } from "./service.ts";

/** All that the service says, now and as it changes. */
export const onState = <M>(to: (state: State) => M) =>
  Subscription.make(
    "state",
    Stream.unwrap(WalletUi.useSync((ui) => Stream.map(ui.changes, (state) => to(state)))),
  );

/** The code that the wallet is asked with, now and as it changes. */
export const onCode = <M>(to: (code: Code | null) => M) =>
  Subscription.make(
    "code",
    Stream.unwrap(WalletUi.useSync((ui) => Stream.map(ui.code, (code) => to(code)))),
  );

/** Up to here a panel is a sheet. `styles.css` says the same. */
const NARROW = "(max-width: 580px)";

/** The browser that draws, now and each time it gets narrow or wide. */
export const onDevice = <M>(to: (device: Device) => M) =>
  HtmlSubscription.onMediaQuery(NARROW, (isNarrow) =>
    to({ system: systemOf(navigator), isNarrow }),
  );

/** One message, after a time. */
export const after = <M>(time: Duration.Input, message: M) =>
  Stream.fromEffect(Effect.as(Effect.sleep(time), message));

/** Says to the service what is at this element, and gives what it is told. */
export const Place = Mount.makeStream(
  "Place",
  { args: { what: Schema.Literals(["Button", "List", "Request"]), open: Schema.NullOr(Panel) } },
  (element: Element, { what }, changes) =>
    Stream.unwrap(
      WalletUi.useSync((ui) =>
        ui.place(
          element,
          what,
          Stream.map(changes, ({ open }) => open),
        ),
      ),
    ),
);
