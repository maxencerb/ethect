// ERC-20 `balanceOf` read over HTTP, with the built-in contract.
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { ACCOUNT, URL, USDC } from "../constants.ts";

void Call.read({ to: Address.makeUnsafe(USDC), data: Erc20.balanceOf(Address.makeUnsafe(ACCOUNT)) })
  .pipe(
    Effect.provide(Transport.layer(mainnet.pipe(Transport.http(URL)))),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  )
  .then(console.log);
