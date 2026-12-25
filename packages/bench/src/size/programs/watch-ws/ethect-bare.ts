// New blocks, and the Transfer events of USDC, pushed over a WebSocket, on the transport alone:
// Transport.bare gives no reader, and watching needs none.
import { Effect, Layer, Stream } from "effect";
import { Socket } from "effect/socket";
import { Address, Block, Erc20, Ev, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { USDC, WSS } from "../constants.ts";

const Pushed = Transport.bare(mainnet.pipe(Transport.webSocket(WSS))).pipe(
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);

const blocks = Block.watch.pipe(
  Stream.runForEach((head) => Effect.sync(() => console.log(head.number))),
);
const transfers = Ev.watch(Erc20.Transfer, { address: Address.makeUnsafe(USDC) }).pipe(
  Stream.runForEach((transfer) => Effect.sync(() => console.log(transfer.value))),
);

void Effect.all([blocks, transfers], { concurrency: "unbounded" }).pipe(
  Effect.provide(Pushed),
  Effect.runPromise,
);
