/** The connection of a wallet. The wallets it needs are of a module this file does not import. */
import { Connection } from "@ethect/core";

export const layer = Connection.layer();
export const remembered = Connection.remembered;
export const kept = <const Name extends string>(name: Name) => Connection.remembered({ name });
export const state = Connection.get;

// The connection in a cookie: what is read is a state of the module, and what is written is text.
export const read = (cookies: string | null) => Connection.fromCookie(cookies);
export const write = Connection.toCookie;
export const named = <const Name extends string>(name: Name) => ({
  read: (cookies: string | null | undefined) => Connection.fromCookie(cookies, { name }),
  write: (state: Connection.State) => Connection.toCookie(state, { name }),
});
