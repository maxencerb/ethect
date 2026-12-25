// A person makes a passkey: the smart account it owns sends, and the gas service pays.
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Bundler, Passkey, Paymaster, SmartAccount } from "@ethect/core/erc4337";
import { GAS, TO, URL } from "../../constants.ts";

const service = mainnet.pipe(Transport.http(GAS));

const Page = Layer.mergeAll(
  Passkey.browser,
  Paymaster.layer(service),
  Bundler.layer(service),
  Transport.layer(mainnet.pipe(Transport.http(URL))),
).pipe(Layer.provide(FetchHttpClient.layer));

void Effect.gen(function* () {
  const passkey = yield* Passkey.create({ name: "alice@example.com" });
  return yield* Tx.send({ to: Address.makeUnsafe(TO), value: 1n }).pipe(
    Effect.provide(SmartAccount.sponsored(SmartAccount.coinbasePasskey(passkey))),
  );
})
  .pipe(Effect.provide(Page), Effect.runPromise)
  .then((receipt) => console.log(receipt.blockNumber));
