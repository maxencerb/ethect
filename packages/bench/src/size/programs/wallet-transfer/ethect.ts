// An ERC-20 transfer from the browser wallet, waited for.
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, type Eip1193, Erc20, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { TO, URL, USDC } from "../constants.ts";

declare const ethereum: Eip1193.Provider;

const App = Layer.merge(
  Signer.wallet(ethereum),
  Transport.layer(mainnet.pipe(Transport.http(URL))),
).pipe(Layer.provide(FetchHttpClient.layer));

void Tx.send(Erc20.at(Address.makeUnsafe(USDC)).transfer(Address.makeUnsafe(TO), 1_000_000n))
  .pipe(Effect.provide(App), Effect.runPromise)
  .then((receipt) => console.log(receipt.blockNumber));
