import { Effect, Layer, Stream } from "effect";
import { Socket } from "effect/socket";
import { Address, Erc20, Ev, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { USDC, WSS } from "../../constants.ts";

const Node = Transport.layer(mainnet.pipe(Transport.webSocket(WSS))).pipe(
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);

void Ev.watch(Erc20.Transfer, { address: Address.makeUnsafe(USDC) }).pipe(
  Stream.runForEach((transfer) => Effect.sync(() => console.log(transfer.value))),
  Effect.provide(Node),
  Effect.runPromise,
);
