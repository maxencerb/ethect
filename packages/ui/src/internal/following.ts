/** What the components follow: the service, the screen, and the time. */
import { type Duration, Effect, Schema, Stream } from "effect";
import { Mount, Subscription } from "effect/ui";
import { HtmlSubscription } from "effect/ui/html";
import {
  type Balance,
  type Capabilities,
  type Code,
  type Device,
  Panel,
  type State,
} from "./data.ts";
import { accountOf } from "./look/account.ts";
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

/** The account that is there, on a network of the app: nothing is read on the others. */
const readOf = (state: State) => {
  const account = accountOf(state);
  return state.networks.some(({ id }) => id === account?.chainId) ? account : undefined;
};

/** The balance of the account that is there. */
export const onBalance = <M>(state: State, to: (balance: Balance) => M) => {
  const account = readOf(state);
  if (account === undefined) return undefined;
  const { address, chainId } = account;
  return Subscription.make("balance", [address, chainId], () =>
    Stream.unwrap(
      WalletUi.useSync((ui) => Stream.map(ui.balance(address, chainId), (balance) => to(balance))),
    ),
  );
};

/** What its wallet can do for it, once that wallet is back. */
export const onCapabilities = <M>(state: State, to: (capabilities: Capabilities) => M) => {
  const account = readOf(state);
  if (account === undefined || state.connection._tag === "Reconnecting") return undefined;
  const { address, chainId, wallet } = account;
  return Subscription.make("capabilities", [wallet.id, address, chainId], () =>
    Stream.unwrap(
      WalletUi.useSync((ui) =>
        Stream.map(ui.capabilities(address, chainId), (capabilities) => to(capabilities)),
      ),
    ),
  );
};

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
