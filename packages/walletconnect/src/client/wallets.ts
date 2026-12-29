/**
 * WalletConnect in a list of wallets, for `Connection` to connect as any other:
 *
 * ```text
 * apps                  one wallet for each app of a phone. It speaks for the sessions made for it
 * wallets               one wallet, for whichever scans the code. It speaks for those made for no app
 *
 * eth_requestAccounts   the session there is. With none, a code for the page to show, and the
 *                       request waits for the wallet that scans it
 * eth_accounts          the session there is, those of earlier visits included. With none, no account
 * anything else         the session's
 * name, icon            its own, and those of the wallet that scanned the code when it is another one
 * shows                 the code while it waits for a wallet, with the link that opens the app on it.
 *                       While a request waits on the phone, the link that opens the app on that: the
 *                       one of its app, or the one that the wallet gave
 * cancel                the code is given up: another wallet was picked. The sessions stay
 * disconnect            the code is given up, if one is shown. Every session it speaks for ends, and
 *                       the wallets are told
 *
 * a code given up       a program that asked for accounts is interrupted, and nothing fails. A script
 *                       that asked with a promise is refused, 4001
 * ```
 */
import { Effect, Layer } from "effect";
import * as Wallets from "@ethect/core/Wallets";
import type { App } from "./app.ts";
import * as List from "./list.ts";
import type { WalletConnect } from "./service.ts";

/** The `id` of WalletConnect in a list of wallets, and in the state of a connection. */
export const id = "walletConnect";

const ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'%3E%3Cpath fill='%233B99FC' d='M0 0h28v28H0z'/%3E%3Cpath fill='%23fff' d='M8.39 10.37C11.49 7.28 16.51 7.28 19.61 10.37L19.98 10.75C20.14 10.9 20.14 11.15 19.98 11.31L18.71 12.58C18.63 12.66 18.5 12.66 18.43 12.58L17.91 12.07C15.75 9.91 12.25 9.91 10.09 12.07L9.54 12.62C9.46 12.7 9.33 12.7 9.26 12.62L7.98 11.34C7.83 11.19 7.83 10.94 7.98 10.78L8.39 10.37ZM22.25 13.01L23.38 14.15C23.54 14.3 23.54 14.55 23.38 14.71L18.26 19.83C18.11 19.98 17.86 19.98 17.7 19.83L14.07 16.19C14.03 16.16 13.97 16.16 13.93 16.19L10.3 19.83C10.14 19.98 9.89 19.98 9.74 19.83L4.62 14.71C4.46 14.55 4.46 14.3 4.62 14.15L5.75 13.01C5.91 12.86 6.16 12.86 6.31 13.01L9.95 16.65C9.98 16.68 10.05 16.68 10.09 16.65L13.72 13.01C13.87 12.86 14.13 12.86 14.28 13.01L17.91 16.65C17.95 16.68 18.02 16.68 18.05 16.65L21.69 13.01C21.84 12.86 22.09 12.86 22.25 13.01Z'/%3E%3C/svg%3E";

const listing = (
  those: ReadonlyArray<List.Listed>,
): Layer.Layer<Wallets.Wallets, never, WalletConnect> =>
  Layer.effect(Wallets.Wallets)(
    Effect.gen(function* () {
      const { add, changes, get } = yield* List.make;
      yield* add(those);
      return { get, changes };
    }),
  );

/**
 * WalletConnect as a wallet of the list, for any wallet that scans its code:
 * `Wallets.all([Wallets.browser, WalletConnect.wallets])`. While it connects, the code to show is in
 * its `shows`, and in `WalletConnect.code`. While there is a session, it has the name and the icon of
 * the phone's wallet.
 */
export const wallets: Layer.Layer<Wallets.Wallets, never, WalletConnect> = listing([
  [{ id, name: "WalletConnect", icon: ICON, kind: "any" }],
]);

/**
 * The apps of phones as wallets of the list, each one a wallet like any other:
 * `Wallets.all([Wallets.browser, WalletConnect.apps([rainbow]), WalletConnect.wallets])`. Each has a
 * code, a session and an end of its own, and what the page has to show for it is in its `shows`.
 */
export const apps = (
  apps: ReadonlyArray<App>,
): Layer.Layer<Wallets.Wallets, never, WalletConnect> => listing(apps.map(List.phone));
