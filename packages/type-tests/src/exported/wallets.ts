/** The connection of a wallet. The wallets it needs are of a module this file does not import. */
import { Connection } from "@ethect/core";
import { Option, Stream } from "effect";

export const layer = Connection.layer();
export const remembered = Connection.remembered;
export const kept = <const Name extends string>(name: Name) => Connection.remembered({ name });
export const state = Connection.get;
export const waiting = Connection.waiting;
export const shown = Stream.map(
  Connection.waiting,
  Option.flatMap(({ shows }) => shows),
);

// The connection in a cookie: what is read is a state of the module, and what is written is text.
export const read = (cookies: string | null) => Connection.fromCookie(cookies);
export const write = Connection.toCookie;
export const named = <const Name extends string>(name: Name) => ({
  read: (cookies: string | null | undefined) => Connection.fromCookie(cookies, { name }),
  write: (state: Connection.State) => Connection.toCookie(state, { name }),
});

// The wallets of a page, over a source that is given.
export const page = <E, R>(wallets: Parameters<typeof Connection.page<E, R>>[0]["wallets"]) =>
  Connection.page({ wallets, remember: { name: "wallet" } });
