/**
 * The connection of a wallet alone: the module `Connection` by its own path, and never
 * `@ethect/core`.
 */
import * as Connection from "@ethect/core/Connection";
import { Option, Schema, Stream } from "effect";

type Wallet = Parameters<typeof Connection.connect>[0];

export const layer = Connection.layer();
export const remembered = Connection.remembered;
export const state = Connection.get;
export const waiting = Connection.waiting;
export const shown = Stream.map(
  Connection.waiting,
  Option.flatMap(({ shows }) => shows),
);
export const connect = (wallet: Wallet) => Connection.connect(wallet);
export const session = Connection.session;
export const watch = Connection.watchAsset;
export const watchOne = (token: Parameters<typeof Connection.watchAsset>[0]) =>
  Connection.watchAsset(token);

export const read = (cookies: string | null) => Connection.fromCookie(cookies);
export const write = Connection.toCookie;
// a state as a field of data of one's own
export const Session = Schema.Struct({ user: Schema.String, wallet: Connection.State });
export const withState = <const Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.Struct({ ...fields, wallet: Connection.State });
export const encodeState = Schema.encodeEffect(Connection.State);
export const accountsIn = (state: Connection.State.Encoded) =>
  state._tag === "Connected" ? state.accounts : [];
