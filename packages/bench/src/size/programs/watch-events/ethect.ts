import { Effect, Stream } from "effect";
import { Address, Erc20, Ev, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { USDC, WSS } from "../../constants.ts";

const Node = Transport.layer(mainnet.pipe(Transport.webSocket(WSS)));

void Ev.watch(Erc20.Transfer, { address: Address.makeUnsafe(USDC) }).pipe(
  Stream.runForEach((transfer) => Effect.sync(() => console.log(transfer.value))),
  Effect.provide(Node),
  Effect.runPromise,
);
