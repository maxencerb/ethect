import { NodeServices } from "@effect/platform-node";
import { Context, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Block, Call } from "@ethect/core";
import { startChains } from "../dev/chains.ts";
import { layers } from "../src/layers.ts";
import type { Portfolio } from "../src/portfolio.ts";
import type { Settings } from "../src/settings.ts";

/** Three chains with something in them, started once for a file. */
export class Local extends Context.Service<Local, Settings>()("test/Local") {}

export const Chains = Layer.effect(
  Local,
  Effect.map(startChains, (chains) => ({ chains, prices: "http://127.0.0.1:1/prices" })),
).pipe(
  Layer.provide(Layer.merge(NodeServices.layer, FetchHttpClient.layer)),
  Layer.provide(Layer.succeed(Block.Interval, "20 millis")),
);

export const ALICE = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
export const BOB = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

/** What was asked of each node, by its URL: each request, as it was sent. */
export type Asked = Record<string, Array<string>>;

/** Runs a program as a new process would: with memories of its own, and what it asked noted. */
export const fresh =
  (settings: Settings, asked: Asked = {}) =>
  <A, E>(program: Effect.Effect<A, E, Layer.Success<ReturnType<typeof layers>>>) => {
    const noted: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST") {
        (asked[request.url.replace(/\/$/, "")] ??= []).push(await request.clone().text());
      }
      return fetch(request);
    };
    return program.pipe(
      Effect.provide(layers(settings)),
      Effect.provide(Call.caching({ capacity: 1000 })),
      Effect.provideService(FetchHttpClient.Fetch, noted),
    );
  };

/** What an account holds on a chain, as `symbol: units`. */
export const held = ({ chains }: Portfolio, id: number, owner: string) =>
  Object.fromEntries(
    (chains.find((chain) => chain.id === id)?.holdings ?? [])
      .filter((holding) => holding.owner === owner.toLowerCase())
      .map(({ symbol, units }) => [symbol, units]),
  );
