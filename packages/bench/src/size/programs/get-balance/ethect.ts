// One `eth_getBalance` over HTTP: the program of the docs' "Bundle size" table.
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";
import { ACCOUNT, URL } from "../constants.ts";

void Eth.getBalance(Address.makeUnsafe(ACCOUNT), "latest")
  .pipe(
    Effect.provide(Transport.layer(mainnet.pipe(Transport.http(URL)))),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  )
  .then(console.log);
