import { Effect, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import type { Holding } from "./portfolio.ts";

/** Prices in dollars, by `priceKey`. One that is not known is absent. */
export const Prices = Schema.Record(Schema.String, Schema.Number);
export type Prices = typeof Prices.Type;

/** A token is known by its chain and its address: anyone can name a token USDC. */
export const priceKey = (chain: number, { token }: Pick<Holding, "token">) =>
  `${chain}:${token ?? "ether"}`;

/** Asks a service for prices, once each. `undefined` when they cannot be had now. */
export const fetchPrices = (url: string | undefined, keys: ReadonlyArray<string>) =>
  keys.length === 0
    ? Effect.succeed<Prices>({})
    : url === undefined
      ? Effect.succeed(undefined)
      : HttpClient.get(url, { urlParams: { tokens: [...new Set(keys)].sort().join(",") } }).pipe(
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap(HttpClientResponse.schemaBodyJson(Prices)),
          Effect.timeout("2 seconds"),
          Effect.orElseSucceed(() => undefined),
        );
