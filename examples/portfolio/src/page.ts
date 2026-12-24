import { Effect, Schema } from "effect";
import { Portfolio, portfolio } from "./portfolio.ts";
import { fetchPrices, Prices } from "./prices.ts";
import { Settings } from "./settings.ts";

/** What the page shows. The server reads it first, then the browser again as time goes by. */
export const Shown = Schema.Struct({
  portfolio: Portfolio,
  /** Absent when the prices could not be had: amounts are shown without a value. */
  prices: Schema.optionalKey(Prices),
});
export type Shown = typeof Shown.Type;

/** What the server sends beside the HTML, for the browser to go on from. */
export const Page = Schema.fromJsonString(
  Schema.toCodecJson(
    Schema.Struct({
      typed: Schema.Array(Schema.String),
      shown: Shown,
      settings: Settings,
      /** What the server read of the chains and that does not change, as `Call.recorded` gave it. */
      cache: Schema.Unknown,
    }),
  ),
);
export type Page = typeof Page.Type;

export const read = (settings: Settings, typed: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const found = yield* portfolio(settings, typed);
    const symbols = found.chains.flatMap(({ holdings }) => holdings.map(({ symbol }) => symbol));
    const prices = yield* fetchPrices(settings.prices, symbols);
    return { portfolio: found, ...(prices && { prices }) } satisfies Shown;
  });
