/** A relay of one's own in the exports of a library. */
import { RelayServer } from "@ethect/walletconnect/server";
import { Effect } from "effect";

export const layer = RelayServer.layer();
export const options: RelayServer.Options = { path: "/relay", limits: { keptFor: "1 hour" } };
export const own = RelayServer.layer(options);
export const allow = ({ id, origin, projectId }: RelayServer.Client) =>
  Effect.succeed(id !== "" && origin === undefined && projectId === undefined);
export const limited = (limits: RelayServer.Limits) => RelayServer.layer({ allow, limits });
