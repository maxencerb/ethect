/** What a program is run with: transports, by chain. */
import { Transport } from "@ethect/core";
import { read } from "./calls.js";

export const http = Transport.http("https://rpc.example");
export const chains = Transport.chains({
  1: Transport.http("https://mainnet.example"),
  8453: Transport.http("https://base.example"),
});
export const onBase = read.pipe(Transport.on(8453));
