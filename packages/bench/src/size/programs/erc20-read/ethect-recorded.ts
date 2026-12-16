// The ERC-20 read on a server that sends what that read got: what Call.recorded adds.
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { ACCOUNT, URL, USDC } from "../constants.ts";

void Erc20(Address.makeUnsafe(USDC))
  .balanceOf(Address.makeUnsafe(ACCOUNT))
  .pipe(
    Call.recorded,
    Effect.provide(Transport.layer(mainnet.pipe(Transport.http(URL)))),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  )
  .then(console.log);
