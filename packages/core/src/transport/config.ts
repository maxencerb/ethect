import { type Config, type Duration, Effect, Layer } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import type * as Socket from "effect/socket/Socket";
import {
  type Configured,
  configured,
  missed,
  placed,
  type Unread,
} from "../internal/configured.ts";
import { batched } from "./batched.ts";
import { called, type Connector, connect, named, nowhereFor } from "./connector.ts";
import { over, schemes as httpSchemes } from "./http.ts";
import type { Subscriptions, Transport } from "./service.ts";
import type { HttpOptions, SocketOptions } from "./Transport.ts";
import { named as nameOfUrl, reveal, type Url, wrongWith } from "./url.ts";
import { layer as overSocket, schemes as socketSchemes } from "./webSocket.ts";

/** The connector of a URL that is read from a `Config`, when the layer is built. */
const fromConfig =
  <Provided, R>(
    config: Config.Config<Url | URL>,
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
      readonly transport: (url: Url | URL) => Layer.Layer<Provided, never, R>;
    },
    timeout: Duration.Input | undefined,
  ): Connector<R, Provided> =>
  (chain) => {
    /** The node is named once its URL is known: by its host, or by the variable of a secret one. */
    const node = { name: "<redacted>", timeout };
    const failed = (wrong: string) =>
      Effect.fail(nowhereFor(chain, `${verb} found no URL for ${called(chain)}${wrong}`));
    const refused = (names: ReadonlyArray<string>) =>
      failed(` in ${placed(names)}: one starts with ${schemes}`);
    const read = Layer.unwrap(
      Effect.matchEffect(configured(config), {
        onFailure: (unread: Unread) =>
          unread.wrong === "refused" ? refused(unread.names) : failed(`: ${missed(unread)}`),
        onSuccess: ({ names, value: url }: Configured<Url | URL>) => {
          if (wrongWith(url) !== undefined || !starts.test(String(reveal(url)))) {
            return refused(names);
          }
          node.name = nameOfUrl(url);
          return Effect.succeed(transport(url));
        },
      }),
    );
    // its failure is in the type of a layer made of a chain, and of no transport
    return connect(chain, named(read as Layer.Layer<Provided, never, R>, node));
  };

/**
 * Transport: {@link http} to a URL that a `Config` says, for the chain it is piped into:
 * `mainnet.pipe(Transport.httpConfig(Config.Redacted("RPC_URL")))`.
 *
 * It is read when the layer is built, from the environment or from the `ConfigProvider` of the
 * program. `Config.Redacted` keeps the URL a secret, named `<redacted:RPC_URL>`. One that is not
 * set, or that is no URL, is `TransportUnknownChain`, which names the variable: `Transport.layer`
 * fails with it as it is built, and `Transport.chains` where the chain is first used.
 */
export const httpConfig = (
  config: Config.Config<Url | URL>,
  options: HttpOptions = {},
): Connector<HttpClient.HttpClient> =>
  fromConfig<Transport, HttpClient.HttpClient>(
    config,
    {
      verb: "Transport.httpConfig",
      schemes: httpSchemes,
      starts: /^(?:https?:\/)?\//i,
      transport: (url) => over(url, options, batched),
    },
    options.timeout,
  );

/**
 * Transport: {@link webSocket} to a URL that a `Config` says, for the chain it is piped into:
 * `mainnet.pipe(Transport.webSocketConfig(Config.Redacted("RPC_WS_URL")))`. It is read, and one that
 * is no URL fails, as {@link httpConfig} says.
 */
export const webSocketConfig = (
  config: Config.Config<Url | URL>,
  options?: SocketOptions,
): Connector<Socket.WebSocketConstructor, Transport | Subscriptions> =>
  fromConfig<Transport | Subscriptions, Socket.WebSocketConstructor>(
    config,
    {
      verb: "Transport.webSocketConfig",
      schemes: socketSchemes,
      // a platform reads `https://` as `wss://`
      starts: /^(?:(?:ws|http)s?:\/)?\//i,
      transport: (url) => overSocket(url, options),
    },
    options?.timeout,
  );
