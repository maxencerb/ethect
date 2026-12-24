import { Data, Effect, Layer, Schema, SchemaTransformation } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { Address } from "@ethect/core";
import { Indexer } from "./Indexer.ts";
import { Store } from "./Store.ts";

// Digits and nothing else: `NumberFromString` alone also takes `-1`, `1e0` and an empty text.
const Int = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^\d+$/)),
  Schema.decodeTo(Schema.Natural, SchemaTransformation.numberFromString),
);

/** `21000000:14`: the block and the log index of the last row of the page before. */
const Place = Schema.TemplateLiteralParser([Int, ":", Int]);

const ListParams = Schema.Struct({
  chain: Int,
  contract: Schema.optionalKey(Address.schema),
  account: Schema.optionalKey(Address.schema),
  before: Schema.optionalKey(Place),
  limit: Int.pipe(
    Schema.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
    Schema.withDecodingDefaultKey(Effect.succeed("50")),
  ),
});

class NotFollowed extends Data.TaggedError("NotFollowed")<{ readonly message: string }> {}

const listParams = Effect.gen(function* () {
  const { chain, before, ...params } = yield* HttpRouter.schemaParams(ListParams);
  const indexer = yield* Indexer;
  const sources = yield* indexer.status;
  if (!sources.some(({ chainId }) => chainId === chain)) {
    return yield* new NotFollowed({ message: `Nothing is followed on chain ${chain}` });
  }
  return {
    ...params,
    chainId: chain,
    before: before && { block: before[0], logIndex: before[2] },
  };
});

// Until the library writes amounts: `BigDecimal.format` gives `1.5e+0` for one with 16 decimals.
/** Units as text, every digit: `1500000n` with 6 decimals is `1.5`. */
const exact = (units: bigint, decimals: number): string => {
  if (units < 0n) return `-${exact(-units, decimals)}`;
  const text = units.toString().padStart(decimals + 1, "0");
  const point = text.length - decimals;
  const fraction = text.slice(point).replace(/0+$/, "");
  return fraction ? `${text.slice(0, point)}.${fraction}` : text.slice(0, point);
};

/** A page of rows, and the `before` that asks for the next one. */
const page = (
  rows: ReadonlyArray<{ readonly block: number; readonly logIndex: number }>,
  limit: number,
) => {
  const last = rows.length === limit ? rows.at(-1) : undefined;
  return HttpServerResponse.json({ rows, next: last ? `${last.block}:${last.logIndex}` : null });
};

/** What the caller can get wrong, told in words. What we got wrong is logged, and is a 500. */
const wrong: Record<string, number | undefined> = { SchemaError: 400, NotFollowed: 404 };

const answer = <E extends { readonly _tag: string; readonly message: string }, R>(
  handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
  Effect.catch(handler, (error) => {
    const status = wrong[error._tag];
    return status === undefined
      ? Effect.as(
          Effect.logError(error),
          HttpServerResponse.jsonUnsafe({ error: "Something failed on our side" }, { status: 500 }),
        )
      : Effect.succeed(HttpServerResponse.jsonUnsafe({ error: error.message }, { status }));
  });

const get = <E extends { readonly _tag: string; readonly message: string }, R>(
  path: HttpRouter.PathInput,
  handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) => HttpRouter.add("GET", path, answer(handler));

const status = Effect.gen(function* () {
  const indexer = yield* Indexer;
  const sources = yield* indexer.status;
  return yield* HttpServerResponse.json(
    sources.map(({ chainId, address, savedBlock, headBlock, error }) => ({
      chainId,
      contract: address,
      savedBlock: savedBlock === undefined ? null : Number(savedBlock),
      headBlock: headBlock === undefined ? null : Number(headBlock),
      error: error ?? null,
    })),
  );
});

const transfers = Effect.gen(function* () {
  const store = yield* Store;
  const filter = yield* listParams;
  return yield* page(yield* store.transfers(filter), filter.limit);
});

const vaultEvents = Effect.gen(function* () {
  const store = yield* Store;
  const filter = yield* listParams;
  return yield* page(yield* store.vaultEvents(filter), filter.limit);
});

const balances = Effect.gen(function* () {
  const store = yield* Store;
  const { account } = yield* HttpRouter.schemaPathParams(
    Schema.Struct({ account: Address.schema }),
  );
  const held = yield* store.balances(account);
  return yield* HttpServerResponse.json(
    held.map(({ units, ...balance }) => ({
      ...balance,
      units: String(units),
      // A token that does not say its decimals has no amount to show: the units are all there is.
      amount: balance.decimals === null ? null : exact(units, balance.decimals),
    })),
  );
});

/** The routes: every list is of what was indexed, nothing is read from a chain on a request. */
export const Api = Layer.mergeAll(
  get("/status", status),
  get("/transfers", transfers),
  get("/vault-events", vaultEvents),
  get("/balances/:account", balances),
);
