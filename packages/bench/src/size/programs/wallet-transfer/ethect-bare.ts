// An ERC-20 transfer from the browser wallet, waited for, on the transport alone: Transport.bare
// gives no reader, and a send needs none.
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, type Eip1193, Erc20, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { TO, URL, USDC } from "../constants.ts";

declare const ethereum: Eip1193.Provider;

const App = Layer.merge(
  Signer.wallet(ethereum),
  Transport.bare(mainnet.pipe(Transport.http(URL))),
).pipe(Layer.provide(FetchHttpClient.layer));

void Tx.send({
  to: Address.makeUnsafe(USDC),
  data: Erc20.transfer(Address.makeUnsafe(TO), 1_000_000n),
})
  .pipe(Effect.provide(App), Effect.runPromise)
  .then((receipt) => console.log(receipt.blockNumber));
