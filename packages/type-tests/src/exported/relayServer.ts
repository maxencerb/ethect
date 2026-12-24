/** A relay of one's own in the exports of a library. */
import { RelayServer } from "@ethect/walletconnect/server";
import { Effect, Option } from "effect";
import { HttpServerRequest } from "effect/http";

export const layer = RelayServer.layer();
export const options: RelayServer.Options = {
  path: "/relay",
  url: "wss://relay.example.com",
  limits: { keptFor: "1 hour" },
};
export const own = RelayServer.layer(options);
export const allow = ({ id, origin, projectId }: RelayServer.Client) =>
  Effect.succeed(id !== "" && origin === undefined && projectId === undefined);
export const limited = (limits: RelayServer.Limits) => RelayServer.layer({ allow, limits });
/** The request a client came with is in the context of `allow`, and in that of nothing else. */
export const near = RelayServer.layer({
  allow: () =>
    Effect.map(HttpServerRequest.HttpServerRequest, ({ remoteAddress }) =>
      Option.isSome(remoteAddress),
    ),
});
// @ts-expect-error an address with no scheme names no relay
export const nowhere = RelayServer.layer({ url: "relay.example.com" });
