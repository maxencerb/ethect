import { Effect, Layer, Redacted } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import type * as Socket from "effect/socket/Socket";
import type * as Chain from "../chain/Chain.ts";
import { variable } from "../internal/variable.ts";
import { type Connector, connect, named, nowhereFor } from "./connector.ts";
import { layer as overHttp, schemes as httpSchemes } from "./http.ts";
import type { Subscriptions, Transport } from "./service.ts";
import type { HttpOptions, SocketOptions } from "./Transport.ts";
import type { TransportUnknownChain } from "./unknownChain.ts";
import { type Url, wrongWith } from "./url.ts";
import { layer as overSocket, schemes as socketSchemes } from "./webSocket.ts";

/** What is wrong with a variable that has to hold the URL of a chain. */
const message = (verb: string, name: string, chain: Chain.Any, wrong: string) =>
  `${verb} has no URL for chain ${chain.id}: ${wrong.replace("{name}", `the variable ${name}`)}`;

/** The connector of a URL that is read from the environment when the layer is built. */
const fromEnv =
  <R, Provided>(
    name: string,
    {
      schemes,
      starts,
      transport,
      verb,
    }: {
      readonly verb: string;
      /** How its URLs start, in words, and as a value is checked. In a page, a path is a URL. */
      readonly schemes: string;
      readonly starts: RegExp;
      readonly transport: (url: Url) => Layer.Layer<Provided, never, R>;
    },
    timeout: HttpOptions["timeout"],
  ): Connector<R, Provided> =>
  (chain) => {
    const failed = (wrong: string): Effect.Effect<never, TransportUnknownChain> =>
      Effect.fail(nowhereFor(chain, message(verb, name, chain, wrong)));
    const read = Layer.unwrap(
      Effect.matchEffect(variable(name), {
        onFailure: () => failed("{name} cannot be read"),
        onSuccess: (url) => {
          if (url === undefined) return failed("{name} is not set, or is empty");
          return wrongWith(url) === undefined && starts.test(Redacted.value(url))
            ? Effect.succeed(transport(url))
            : failed(`{name} holds no URL that can be read. One starts with ${schemes}`);
        },
      }),
    );
    // its failure is in the type of a layer made of a chain, and of no transport
    return connect(
      chain,
      named(read as Layer.Layer<Provided, never, R>, { name: `<redacted:${name}>`, timeout }),
    );
  };

/**
 * Transport: {@link http} to the URL in a variable of the environment, for the chain it is piped
 * into: `mainnet.pipe(Transport.httpFromEnv("RPC_URL"))`.
 *
 * The variable is read through Effect's `Config` when the layer is built, so a `ConfigProvider` of
 * the program answers too. Its URL is a secret, named `<redacted:RPC_URL>`. One that is not set, or
 * holds no URL, is `TransportUnknownChain`, which names the variable: `Transport.layer` fails with
 * it as it is built, and `Transport.chains` where the chain is first used.
 *
 * It asks for an `HttpClient`, as {@link http} does.
 */
export const httpFromEnv = (
  name: string,
  options: HttpOptions = {},
): Connector<HttpClient.HttpClient> =>
  fromEnv<HttpClient.HttpClient, Transport>(
    name,
    {
      verb: "Transport.httpFromEnv",
      schemes: httpSchemes,
      starts: /^(?:https?:\/)?\//i,
      transport: (url) => overHttp(url, options),
    },
    options.timeout,
  );

/**
 * Transport: {@link webSocket} to the URL in a variable of the environment, for the chain it is
 * piped into: `mainnet.pipe(Transport.webSocketFromEnv("RPC_WS_URL"))`. The variable is read, and
 * one that holds no URL fails, as {@link httpFromEnv} says.
 *
 * It asks for a `Socket.WebSocketConstructor`, as {@link webSocket} does.
 */
export const webSocketFromEnv = (
  name: string,
  options?: SocketOptions,
): Connector<Socket.WebSocketConstructor, Transport | Subscriptions> =>
  fromEnv<Socket.WebSocketConstructor, Transport | Subscriptions>(
    name,
    {
      verb: "Transport.webSocketFromEnv",
      schemes: socketSchemes,
      // a platform reads `https://` as `wss://`
      starts: /^(?:(?:ws|http)s?:\/)?\//i,
      transport: (url) => overSocket(url, options),
    },
    options?.timeout,
  );
