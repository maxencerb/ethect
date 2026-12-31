/** What the headless components show, as functions of the state: for a page that is not made with effect/ui. */
import type { Device, State } from "../internal/data.ts";
import { askedScreen, firstScreen, type Screen, type Seen } from "../internal/list/screen.ts";
import { allNetworks, type NetworkScreen, oneNetwork } from "../internal/networks/screen.ts";
import {
  type ShownAccount,
  type ShownNetwork,
  shownOf,
  type ShownWallet,
  walletsOf as shownWallets,
} from "../internal/look/shown.ts";
import { ordered } from "../internal/look/wallets.ts";
import { requestOf as waitsIn } from "../internal/reading.ts";
import { requestScreen, type RequestScreen } from "../internal/request/screen.ts";
import type { Language } from "../internal/text/language.ts";
import { textsOf } from "../internal/text/say.ts";

export { start } from "../internal/data.ts";
export { systemOf } from "../internal/phone.ts";

/** In which words, and for which device. */
export interface For {
  /** The texts, from `@ethect/ui/locales` or your own. Default: English. */
  readonly language?: Language;
  /** What the page is on: `Headless.systemOf(navigator)`. A phone opens an app where a computer has a code. Default: `"other"`. */
  readonly system?: Device["system"];
}

const seenOf = (state: State, { language, system = "other" }: For): Seen => ({
  texts: textsOf(language),
  device: { system, isNarrow: false },
  state,
  wallets: ordered(state),
  pressed: null,
});

/** The account to show, with `isUnsure` while its wallet reconnects. None when there is no account. */
export const accountOf = (state: State, options: For = {}): ShownAccount | undefined =>
  shownOf(textsOf(options.language), state);

/** All the wallets, in the order of the list: the one that was used last first. */
export const walletsOf = (state: State, options: For = {}): ReadonlyArray<ShownWallet> => {
  const { device, texts, wallets } = seenOf(state, options);
  return shownWallets(texts, device, state, wallets);
};

/** The networks of the app, in its order. */
export const networksOf = (state: State, options: For = {}): ReadonlyArray<ShownNetwork> =>
  allNetworks(textsOf(options.language), state).networks;

/**
 * What a list of wallets shows: those to pick from, or, with the `id` of the one that was picked, how it goes
 * with that one. A failure stays until the choice is cleared.
 *
 * ```ts
 * const screen = Headless.screenOf(state, picked);
 * ```
 */
export const screenOf = (state: State, wallet?: string, options: For = {}): Screen => {
  const seen = seenOf(state, options);
  const { picked, waiting } = state;
  const isAsked =
    picked?.wallet === wallet || (waiting?.wallet === wallet && waiting?.for === "Connect");
  return wallet !== undefined && isAsked ? askedScreen(seen, wallet) : firstScreen(seen);
};

/**
 * What a list of networks shows: those to pick from, or, with the `id` of the one that was picked, how the
 * change goes. A failure stays until the choice is cleared.
 */
export const networkScreenOf = (
  state: State,
  chainId?: number,
  options: For = {},
): NetworkScreen => {
  const { device, texts } = seenOf(state, options);
  return chainId !== undefined && state.moving?.chainId === chainId
    ? oneNetwork(texts, device, state, chainId)
    : allNetworks(texts, state);
};

/**
 * What waits in the wallet: a message, a payment, another network. This gives a `"Wait"` at once.
 * `WalletRequest` waits a second before it shows one for a new request.
 */
export const requestOf = (state: State, options: For = {}): RequestScreen | undefined => {
  const request = waitsIn(state);
  const { device, texts } = seenOf(state, options);
  return request && requestScreen(texts, device, state, request, { late: request.id, long: null });
};
