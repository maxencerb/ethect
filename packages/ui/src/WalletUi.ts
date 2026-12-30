/**
 * The wallet interface of an app, over what the app was given: the wallets of `Connection.page`, and
 * the chains of its `Transport`. Nothing is said twice.
 *
 * ```text
 * WalletUi.element()     <ethect-wallet>, for any page: HTML, React, Vue
 * WalletUi.layer()       what the components of an effect/ui app need: WalletButton, WalletList, …
 *
 * WalletUi.connect       the connection, from the host or the list when there is none
 * WalletUi.open(panel)   "wallets", "account" or "networks"
 * WalletUi.close
 * ```
 */
import { Effect, type Layer, Option, Stream } from "effect";
import type { Query } from "effect/ui";
import {
  type Address,
  type Call,
  type Connection,
  type Signer,
  type Transport,
  type Wallets,
} from "@ethect/core";
import { Ens } from "@ethect/core/ens";
import type { GetBalance } from "./internal/balances.ts";
import type { WalletButtonProps } from "./internal/button/view.ts";
import type { GetCapabilities } from "./internal/capabilities.ts";
import type { CopyCode, Move, Pick, Tell } from "./internal/commands.ts";
import type { Panel, State } from "./internal/data.ts";
import * as Built from "./internal/layer.ts";
import type { Look } from "./internal/props.ts";
import { WalletUi } from "./internal/service.ts";
import type { Language } from "./internal/text/language.ts";

export { GetBalance } from "./internal/balances.ts";
export { GetCapabilities } from "./internal/capabilities.ts";
export { commands, CopyCode, Move, Pick, Tell } from "./internal/commands.ts";
export {
  Capability,
  Code,
  Device,
  Failure,
  Moving,
  MovingFailure,
  Network,
  Panel,
  Picked,
  Profile,
  Shown,
  State,
  Waiting,
} from "./internal/data.ts";
export { type Told, WalletUi } from "./internal/service.ts";
export { Unavailable } from "./internal/unavailable.ts";

/**
 * What an app gives. The look is that of the list on a page with no button, which a program opens: a
 * component has its own, in its props.
 */
export interface Options<R = never> extends Look {
  /**
   * The name and the picture of an account, for those that have one. Default: none, and the page
   * shows the address and a landscape drawn from it. {@link ens} reads them from ENS. One that
   * fails is as one that has none.
   */
  readonly profile?: (
    address: Address.Address,
  ) => Effect.Effect<{ readonly name?: string; readonly picture?: string }, unknown, R>;
}

/** What `<ethect-wallet>` starts from. An attribute of the tag wins over it. */
export interface ElementOptions<R = never> extends Options<R>, WalletButtonProps {
  /**
   * The languages of the page beside English, from `@ethect/ui/locales`. The tag takes the one that
   * its `locale` attribute names, else the one of the nearest `lang` around it, else English. A
   * `language` that is given takes the place of English.
   */
  readonly locales?: ReadonlyArray<Language>;
}

/** What the wallet interface is made over. */
export type Needs = Connection.Connection | Wallets.Wallets | Transport.Chains | Call.Reader;

/**
 * What the layers of this package give: the service, what its components read, and their Commands, which
 * are what they do with it.
 */
export type Services = WalletUi | GetBalance | GetCapabilities | CopyCode | Move | Pick | Tell;

/**
 * Layer: what the components of this package need, for an app made with effect/ui. A program can
 * open the list with nothing drawn on the page: it is added at the end of the page or its open modal dialog.
 */
export const layer: <R = never>(options?: Options<R>) => Layer.Layer<Services, never, Needs | R> =
  Built.layer;

/**
 * Layer: the tag `<ethect-wallet>`, a {@link WalletButton} that any page can hold. It is there for as
 * long as the layer is: a tag that was in the page before is drawn then, and one that comes later is
 * as it comes.
 *
 * ```html
 * <ethect-wallet locale="fr" show="avatar name balance" size="small"></ethect-wallet>
 * ```
 *
 * ```text
 * locale           one of `locales`, by its tag. Default: the nearest `lang`, else English
 * show             any of avatar, name, balance and network, with a space between
 * size             small
 * network-button   icon, name or false
 * requests         false
 * ```
 *
 * It draws in a shadow root. The page can set `--ethect-…` variables. The font, colour scheme,
 * visibility and pointer events come from the page too.
 *
 * What the button reports is an event of the tag, with a name in small letters: `connected`,
 * `disconnected` and `switchednetwork`. Its `detail` has the rest.
 *
 * ```js
 * document.querySelector("ethect-wallet")?.addEventListener("connected", ({ detail }) => {
 *   console.log(detail.accounts);
 * });
 * ```
 */
export const element: <R = never>(
  options?: ElementOptions<R>,
) => Layer.Layer<Services | Query.Cache, never, Needs | R> = Built.element;

/**
 * The connection. With nobody connected, it asks the wallet that hosts the page, or opens the
 * list and waits for the person to connect.
 *
 * ```ts
 * const { accounts } = yield* WalletUi.connect;
 * const signature = yield* Signer.signMessage("Hello");
 * ```
 *
 * Closing the list is `Signer.Rejected` unless a wallet can still answer. An interruption closes
 * the list it opened unless another program waits for it.
 */
export const connect: Effect.Effect<Connection.Connected, Signer.Rejected, WalletUi> = WalletUi.use(
  (ui) => ui.connect,
);

/** Opens a panel. With no account to show, it asks the host or opens the list of wallets. */
export const open = (panel: Panel): Effect.Effect<void, never, WalletUi> =>
  WalletUi.use((ui) => ui.open(panel));

/** Closes the panel that is open, as its person would. */
export const close: Effect.Effect<void, never, WalletUi> = WalletUi.use((ui) => ui.close);

/** What the components show, now and each time it changes: for one of your own. */
export const changes: Stream.Stream<State, never, WalletUi> = Stream.unwrap(
  WalletUi.useSync((ui) => ui.changes),
);

/**
 * For `profile`: the ENS name of an account and its avatar, as `Ens.avatar` gives it. A name that
 * does not point back to the account is none.
 *
 * ```ts
 * WalletUi.element({ profile: WalletUi.ens }).pipe(
 *   Layer.provide(Ens.layer()),
 *   Layer.provide(Transport.fromChains(mainnet)),
 * );
 * ```
 */
export const ens: (
  address: Address.Address,
) => Effect.Effect<
  { readonly name?: string; readonly picture?: string },
  Ens.Error | Transport.Error,
  Ens.Ens
> = Effect.fnUntraced(function* (address) {
  const name = yield* Ens.name(address);
  if (Option.isNone(name)) return {};
  const avatar = yield* Effect.orElseSucceed(Ens.avatar(name.value), () => Option.none<string>());
  return { name: name.value, ...(Option.isSome(avatar) && { picture: avatar.value }) };
});
