/** A relay of one's own alone: the module by its own path, and never an entry point. */
import * as RelayServer from "@ethect/walletconnect/server/RelayServer";

export const layer = RelayServer.layer({ limits: { requestsPerSecond: 10 } });
export const relayOf = (options: RelayServer.Options) => RelayServer.layer(options);
