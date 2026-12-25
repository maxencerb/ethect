// The page lists the wallets that are installed, connects one, remembers it, and sends with it.
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Connection, Signer, Transport, Tx, Wallets } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { TO, URL } from "../../constants.ts";

const App = Signer.connected().pipe(
  Layer.provideMerge(Connection.remembered()),
  Layer.provideMerge(Wallets.browser),
  Layer.provideMerge(Transport.layer(mainnet.pipe(Transport.http(URL)))),
  Layer.provide(FetchHttpClient.layer),
);

void Effect.gen(function* () {
  const [wallet] = yield* Wallets.get;
  yield* Connection.connect(wallet!);
  return yield* Tx.send({ to: Address.makeUnsafe(TO), value: 1n });
})
  .pipe(Effect.provide(App), Effect.runPromise)
  .then((receipt) => console.log(receipt.blockNumber));
