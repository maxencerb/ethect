// The page shows a code, a phone scans it, and the wallet of the phone signs.
import { Effect, Layer } from "effect";
import { Socket } from "effect/socket";
import { Signer, Wallets } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { WalletConnect } from "@ethect/walletconnect";
import { APP, MESSAGE } from "../../constants.ts";

const App = WalletConnect.layer({
  projectId: "a project id",
  metadata: APP,
  chains: [mainnet],
}).pipe(Layer.provide(Wallets.storage), Layer.provide(Socket.layerWebSocketConstructorGlobal));

void Effect.gen(function* () {
  const { uri, approval } = yield* WalletConnect.connect();
  console.log(uri);
  const session = yield* approval;
  return yield* Signer.signMessage(MESSAGE).pipe(Effect.provide(session.signer));
})
  .pipe(Effect.provide(App), Effect.runPromise)
  .then(console.log);
