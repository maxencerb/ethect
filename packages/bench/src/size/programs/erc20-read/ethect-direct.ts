// ERC-20 `balanceOf` read over HTTP with the reader that does not batch: no multicall is shipped.
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { ACCOUNT, URL, USDC } from "../constants.ts";

void Erc20(Address.makeUnsafe(USDC))
  .balanceOf(Address.makeUnsafe(ACCOUNT))
  .pipe(
    Effect.provide(Layer.merge(Transport.bare(mainnet.pipe(Transport.http(URL))), Call.direct)),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  )
  .then(console.log);
