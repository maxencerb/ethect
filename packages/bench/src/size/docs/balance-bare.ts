// One `eth_getBalance` over HTTP, on a transport that gives no reader: the program reads no contract.
import { Effect } from "effect";
import { Address, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";
import { ACCOUNT, URL } from "../constants.ts";

void Eth.getBalance(Address.makeUnsafe(ACCOUNT), "latest")
  .pipe(Effect.provide(Transport.bare(mainnet.pipe(Transport.http(URL)))), Effect.runPromise)
  .then(console.log);
