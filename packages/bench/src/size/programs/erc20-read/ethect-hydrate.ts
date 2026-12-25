// The ERC-20 read in a browser that takes what a server sent first: what Call.hydrate adds.
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { ACCOUNT, URL, USDC } from "../constants.ts";

declare const sent: Call.Dehydrated;

void Call.hydrate(sent)
  .pipe(
    Effect.andThen(Erc20(Address.makeUnsafe(USDC)).balanceOf(Address.makeUnsafe(ACCOUNT))),
    Effect.provide(Transport.layer(mainnet.pipe(Transport.http(URL)))),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  )
  .then(console.log);
