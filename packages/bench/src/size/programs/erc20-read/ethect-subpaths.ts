// The erc20-read program with every module imported from its own path (see get-balance).
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Address from "@ethect/core/Address";
import * as Call from "@ethect/core/Call";
import * as Erc20 from "@ethect/core/Erc20";
import * as Transport from "@ethect/core/Transport";
import * as Erc20 from "@ethect/core/Erc20";
import { mainnet } from "@ethect/core/chains";
import { ACCOUNT, URL, USDC } from "../constants.ts";

void Call.read({ to: Address.makeUnsafe(USDC), data: Erc20.balanceOf(Address.makeUnsafe(ACCOUNT)) })
  .pipe(
    Effect.provide(Transport.layer(mainnet.pipe(Transport.http(URL)))),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  )
  .then(console.log);
