// The wallet that the page finds in `window.ethereum` connects, and sends.
import { Effect, Layer } from "effect";
import { Address, type Eip1193, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { TO } from "../../constants.ts";

declare const ethereum: Eip1193.Provider;

const Page = Layer.merge(
  Signer.wallet(ethereum),
  Transport.layer(mainnet.pipe(Transport.eip1193(ethereum))),
);

void Tx.send({ to: Address.makeUnsafe(TO), value: 1n })
  .pipe(Effect.provide(Page), Effect.runPromise)
  .then((receipt) => console.log(receipt.blockNumber));
