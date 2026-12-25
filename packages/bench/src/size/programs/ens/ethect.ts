// The address of an ENS name, as the "Names" guide sets it up.
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import { URL } from "../constants.ts";

const Names = Ens.layer().pipe(
  Layer.provide(Transport.layer(mainnet.pipe(Transport.http(URL)))),
  Layer.provide(FetchHttpClient.layer),
);

void Ens.address("vitalik.eth").pipe(Effect.provide(Names), Effect.runPromise).then(console.log);
