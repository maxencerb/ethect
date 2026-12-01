/** The connection of a wallet. The wallets it needs are of a module this file does not import. */
import { Connection } from "@ethect/core";

export const layer = Connection.layer();
export const state = Connection.get;
