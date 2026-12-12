// An ERC-20 transfer with a local key, waited for. Nothing is read: the built-in contract only
// builds the call.
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Erc20, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { KEY, TO, URL, USDC } from "../constants.ts";

const Script = Layer.merge(
  Signer.privateKey(Redacted.make(KEY)),
  Transport.layer(mainnet.pipe(Transport.http(URL))),
).pipe(Layer.provide(FetchHttpClient.layer));

void Tx.send(Erc20.at(Address.makeUnsafe(USDC)).transfer(Address.makeUnsafe(TO), 1_000_000n))
  .pipe(Effect.provide(Script), Effect.runPromise)
  .then((receipt) => console.log(receipt.blockNumber));
