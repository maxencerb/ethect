import { Effect, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

/** The price of each symbol, in dollars. One that is not known is absent. */
export const Prices = Schema.Record(Schema.String, Schema.Number);
export type Prices = typeof Prices.Type;

/** Asks the price of each symbol once. `undefined` when the prices cannot be had now. */
export const fetchPrices = (url: string, symbols: ReadonlyArray<string>) =>
  symbols.length === 0
    ? Effect.succeed({} as Prices)
    : HttpClient.get(url, { urlParams: { symbols: [...new Set(symbols)].sort().join(",") } }).pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Prices)),
        Effect.timeout("2 seconds"),
        Effect.orElseSucceed(() => undefined),
      );

/** Stands for a service that sells prices: the server answers `/api/prices` with it. */
export const fakePrices = (symbols: ReadonlyArray<string>): Prices => {
  const all: Prices = { ETH: 2000, WETH: 2000, USDC: 1, USDT: 1, DAI: 1, OP: 0.75, MKR: 1500 };
  return Object.fromEntries(
    symbols.flatMap((symbol) => {
      const price = all[symbol];
      return price === undefined ? [] : [[symbol, price]];
    }),
  );
};
