// The same transfer with the one function, imported alone, on a transport that gives no reader.
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Signer, Transport, Tx } from "@ethect/core";
import { transfer } from "@ethect/core/Erc20";
import { mainnet } from "@ethect/core/chains";
import { KEY, TO, URL, USDC } from "../constants.ts";

const Script = Layer.merge(
  Signer.privateKey(Redacted.make(KEY)),
  Transport.bare(mainnet.pipe(Transport.http(URL))),
).pipe(Layer.provide(FetchHttpClient.layer));

void transfer(Address.makeUnsafe(TO), 1_000_000n)
  .at(Address.makeUnsafe(USDC))
  .pipe(Tx.send, Effect.provide(Script), Effect.runPromise)
  .then((receipt) => console.log(receipt.blockNumber));
