import { Effect, Schema } from "effect";
import { Portfolio, portfolio } from "./portfolio.ts";
import { fetchPrices, priceKey, Prices } from "./prices.ts";
import type { Settings } from "./settings.ts";

/** All that the browser gets: in the HTML, then from `/api/portfolio` as time goes by. */
export const Page = Schema.Struct({
  typed: Schema.Array(Schema.String),
  portfolio: Portfolio,
  /** Absent when the prices could not be had: amounts are shown without a value. */
  prices: Schema.optionalKey(Prices),
});
export type Page = typeof Page.Type;

export const PageJson = Schema.fromJsonString(Schema.toCodecJson(Page));

/** Reads what the page shows. On the server alone: the settings say where its nodes are. */
export const read = (settings: Settings, typed: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const found = yield* portfolio(settings, typed);
    const keys = found.chains.flatMap(({ id, holdings }) =>
      holdings.map((holding) => priceKey(id, holding)),
    );
    const prices = yield* fetchPrices(settings.prices, keys);
    return { typed, portfolio: found, ...(prices && { prices }) } satisfies Page;
  });
