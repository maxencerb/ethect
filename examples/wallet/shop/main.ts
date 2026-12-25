import { Effect, Layer, ManagedRuntime, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Address, Transport, Tx, Wallets } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { WalletConnect } from "@ethect/walletconnect";
import { Relay } from "@ethect/walletconnect/relay";

const { VITE_RPC_URL, VITE_RELAY_URL } = import.meta.env as Record<string, string | undefined>;
const chain = VITE_RPC_URL ? anvil.pipe(Transport.http(VITE_RPC_URL)) : anvil;
const SHOP = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
const PRICE = 10n ** 16n;

const App = Layer.merge(
  WalletConnect.onRelay({
    metadata: { name: "Flower shop", description: "", url: location.origin, icons: [] },
    chains: [chain],
  }).pipe(
    Layer.provide(
      Relay.acrossTabs(Relay.webSocket({ url: VITE_RELAY_URL ?? "ws://localhost:8787" })),
    ),
  ),
  Transport.layer(chain),
).pipe(
  Layer.provide([Wallets.storage, Socket.layerWebSocketConstructorGlobal, FetchHttpClient.layer]),
);
const runtime = ManagedRuntime.make(App);

const element = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const buy = element<HTMLButtonElement>("buy");
const say = (text: string) => Effect.sync(() => void (element("status").textContent = text));

/** Shows a link until a wallet says yes. The session is then one of `WalletConnect.changes`. */
const link = Effect.gen(function* () {
  const { uri, approval } = yield* WalletConnect.connect();
  element("link").textContent = uri;
  yield* approval;
  yield* say("");
}).pipe(Effect.catch(({ message }) => say(message)));

const pay = (session: WalletConnect.Session) =>
  Effect.gen(function* () {
    yield* say("Look at your wallet…");
    const pending = yield* Tx.submit({ to: SHOP, value: PRICE });
    yield* say("Paid. Waiting for the block…");
    yield* Tx.wait(pending);
    yield* say("Thank you! Your rose is on its way");
  }).pipe(
    Effect.catchTag("SignerRejected", () => say("You refused in your wallet. Nothing was paid")),
    Effect.catch(({ message }) => say(message)),
    Effect.provide(session.signer),
  );

element("again").onclick = () => location.reload();

/** The page is the link, or the wallet that is connected. */
const show = Effect.fnUntraced(function* ([session]: ReadonlyArray<WalletConnect.Session>) {
  element("connect").hidden = session !== undefined;
  element("pay").hidden = session === undefined;
  if (session === undefined) return yield* Effect.forkDetach(link);
  const { accounts } = yield* session.get;
  element("account").textContent = accounts[0] ? Address.checksum(accounts[0].address) : "";
  buy.onclick = () => runtime.runFork(pay(session));
  element("leave").onclick = () => runtime.runFork(session.disconnect);
});
runtime.runFork(Stream.runForEach(WalletConnect.changes, show));
