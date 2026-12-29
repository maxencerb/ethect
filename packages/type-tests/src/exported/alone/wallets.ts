/** The list of wallets alone: the module `Wallets` by its own path, and never `@ethect/core`. */
import * as Wallets from "@ethect/core/Wallets";
import { Effect } from "effect";

export const sources = Wallets.all([Wallets.browser, Wallets.of([])]);
export const changes = Wallets.changes;
export const more = Wallets.more;
export const unread = Effect.flip(Wallets.more);
export const infoOf = (wallet: Wallets.Wallet) => Wallets.info(wallet);
export const shownBy = (wallet: Wallets.Wallet) => wallet.shows;
