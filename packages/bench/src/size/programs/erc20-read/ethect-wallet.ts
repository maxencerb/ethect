// The same read through the browser wallet, on whatever chain its user chose: no HTTP client.
import { Effect } from "effect";
import { Address, Eip1193, Erc20 } from "@ethect/core";
import { ACCOUNT, USDC } from "../constants.ts";

declare const ethereum: Eip1193.Provider;

void Erc20(Address.makeUnsafe(USDC))
  .balanceOf(Address.makeUnsafe(ACCOUNT))
  .pipe(Effect.provide(Eip1193.layer(ethereum)), Effect.runPromise)
  .then(console.log);
