// The erc20-read program with every module imported from its own path (see get-balance).
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Address from "@ethect/core/Address";
import * as Transport from "@ethect/core/Transport";
import { mainnet } from "@ethect/core/chains";
// `Erc20` has no path of its own.
import { Erc20 } from "@ethect/core";
import { ACCOUNT, URL, USDC } from "../constants.ts";

const usdc = Erc20.at(Address.makeUnsafe(USDC));

void usdc
  .balanceOf(Address.makeUnsafe(ACCOUNT))
  .pipe(
    Effect.provide(Transport.layer(mainnet.pipe(Transport.http(URL)))),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  )
  .then(console.log);
