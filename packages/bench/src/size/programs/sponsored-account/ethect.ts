// A smart account owned by a key sends, and the gas service pays.
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Signer, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Bundler, Paymaster, SmartAccount } from "@ethect/core/erc4337";
import { GAS, KEY, TO, URL } from "../../constants.ts";

const service = mainnet.pipe(Transport.http(GAS));

const Account = SmartAccount.sponsored(SmartAccount.coinbase()).pipe(
  Layer.provide([
    Signer.privateKey(Redacted.make(KEY)),
    Paymaster.layer(service),
    Bundler.layer(service),
  ]),
  Layer.provideMerge(Transport.layer(mainnet.pipe(Transport.http(URL)))),
  Layer.provide(FetchHttpClient.layer),
);

void Tx.send({ to: Address.makeUnsafe(TO), value: 1n })
  .pipe(Effect.provide(Account), Effect.runPromise)
  .then((receipt) => console.log(receipt.blockNumber));
