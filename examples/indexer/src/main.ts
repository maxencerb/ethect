import { NodeRuntime } from "@effect/platform-node";
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { App } from "./app.ts";
import type { Source } from "./source.ts";

/** What is followed. Add a line and start again: the new source catches up, the others go on. */
const sources: ReadonlyArray<Source> = [
  {
    chainId: mainnet.id,
    address: Address.makeUnsafe("0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB"),
    fromBlock: 18_928_285n,
  },
  {
    chainId: base.id,
    address: Address.makeUnsafe("0xc1256Ae5FF1cf2719D4937adb3bbCCab2E00A2Ca"),
    fromBlock: 15_620_450n,
  },
];

const Main = Effect.gen(function* () {
  const mainnetUrl = yield* Config.Redacted("MAINNET_RPC_URL");
  const baseUrl = yield* Config.Redacted("BASE_RPC_URL");
  const database = yield* Config.String("DATABASE").pipe(Config.withDefault("data/indexer.db"));
  const port = yield* Config.Port("PORT").pipe(Config.withDefault(4000));
  return App({ sources, database, port }).pipe(
    Layer.provide(
      Transport.chains([
        mainnet.pipe(Transport.http(mainnetUrl)),
        base.pipe(Transport.http(baseUrl)),
      ]),
    ),
  );
}).pipe(Layer.unwrap, Layer.provide(FetchHttpClient.layer));

NodeRuntime.runMain(Layer.launch(Main));
