// The same read with the one function, imported alone.
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Transport } from "@ethect/core";
import { balanceOf } from "@ethect/core/Erc20";
import { mainnet } from "@ethect/core/chains";
import { ACCOUNT, URL, USDC } from "../constants.ts";

void balanceOf(Address.makeUnsafe(ACCOUNT))
  .at(Address.makeUnsafe(USDC))
  .pipe(
    Effect.provide(Transport.layer(mainnet.pipe(Transport.http(URL)))),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  )
  .then(console.log);
