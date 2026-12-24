/**
 * The connection of a wallet alone: the module `Connection` by its own path, and never
 * `@ethect/core`.
 */
import * as Connection from "@ethect/core/Connection";

type Wallet = Parameters<typeof Connection.connect>[0];

export const layer = Connection.layer();
export const remembered = Connection.remembered;
export const state = Connection.get;
export const connect = (wallet: Wallet) => Connection.connect(wallet);
export const session = Connection.session;
export const watch = Connection.watchAsset;
export const watchOne = (token: Parameters<typeof Connection.watchAsset>[0]) =>
  Connection.watchAsset(token);

export const read = (cookies: string | null) => Connection.fromCookie(cookies);
export const write = Connection.toCookie;
