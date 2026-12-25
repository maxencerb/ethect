// ERC-20 `balanceOf` read over HTTP: the contract at an address, its call run as an effect.
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Erc20, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { ACCOUNT, URL, USDC } from "../constants.ts";

void Erc20(Address.makeUnsafe(USDC))
  .balanceOf(Address.makeUnsafe(ACCOUNT))
  .pipe(
    Effect.provide(Transport.layer(mainnet.pipe(Transport.http(URL)))),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  )
  .then(console.log);
