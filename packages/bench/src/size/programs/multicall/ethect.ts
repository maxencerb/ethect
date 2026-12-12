// Ten ERC-20 balances read in one request: `Call.all` merges them into one Multicall3 call.
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { ACCOUNT, TOKENS, URL } from "../constants.ts";

const user = Address.makeUnsafe(ACCOUNT);

void Call.all(
  TOKENS.map((token) => ({ to: Address.makeUnsafe(token), data: Erc20.balanceOf(user) })),
)
  .pipe(
    Effect.provide(Transport.layer(mainnet.pipe(Transport.http(URL)))),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  )
  .then(console.log);
