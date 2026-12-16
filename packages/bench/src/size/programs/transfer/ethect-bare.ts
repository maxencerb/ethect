// The same transfer on a transport that gives no reader: the program reads no contract.
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Erc20, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { KEY, TO, URL, USDC } from "../constants.ts";

const Script = Layer.merge(
  Signer.privateKey(Redacted.make(KEY)),
  Transport.bare(mainnet.pipe(Transport.http(URL))),
).pipe(Layer.provide(FetchHttpClient.layer));

void Erc20(Address.makeUnsafe(USDC))
  .transfer(Address.makeUnsafe(TO), 1_000_000n)
  .pipe(Tx.send, Effect.provide(Script), Effect.runPromise)
  .then((receipt) => console.log(receipt.blockNumber));
