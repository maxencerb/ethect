/** What an app does with ethect: it reads, encodes, signs, listens, and sends then waits. */
import { Deferred, Effect, Fiber, Layer, type Redacted, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Address, Erc20, Ev, Fn, Signature, Signer, Transport, Tx } from "@ethect/core";
import { anvil } from "@ethect/core/chains";

/** Where the node of the test is, the token on it, and the key of who holds the token. */
export interface Setup {
  readonly http: string;
  readonly webSocket: string;
  readonly token: Address.Address;
  readonly key: Redacted.Redacted;
}

const BOB = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
const TEXT = "The same on each runtime";

export const program = ({ http, webSocket, token: address, key }: Setup) => {
  const Pushed = Transport.layer(anvil.pipe(Transport.webSocket(webSocket))).pipe(
    Layer.provide(Socket.layerWebSocketConstructorGlobal),
  );
  const Node = Layer.merge(
    Transport.layer(anvil.pipe(Transport.http(http))),
    Signer.privateKey(key),
  ).pipe(Layer.provide(FetchHttpClient.layer));

  return Effect.gen(function* () {
    const me = yield* Signer.address;
    const token = Erc20(address);
    const held = yield* token.balanceOf(me);

    // The first event is a past one. It comes once the node has the subscription, so the next is pushed.
    const isListening = yield* Deferred.make<void>();
    const listening = yield* Ev.watch(Erc20.Transfer, { address, fromBlock: 0n }).pipe(
      Stream.tap(() => Deferred.succeed(isListening, undefined)),
      Stream.take(2),
      Stream.runCollect,
      Effect.provide(Pushed),
      Effect.forkChild,
    );
    yield* Effect.raceFirst(Deferred.await(isListening), Fiber.join(listening));

    const receipt = yield* Tx.send(token.transfer(BOB, 5n));
    const transfers = yield* Fiber.join(listening);
    const signature = yield* Signer.signMessage(TEXT);

    return {
      runtime: navigator.userAgent,
      held: String(held),
      left: String(yield* token.balanceOf(me)),
      encoded: yield* Fn.encodeCall(Erc20.transfer(BOB, 5n)),
      signature,
      signer: yield* Signature.recoverMessage(TEXT, signature),
      sent: [receipt.status, receipt.transactionHash, String(receipt.blockNumber)],
      heard: transfers.map(({ to, value, log }) => [to, String(value), log.transactionHash]),
    };
  }).pipe(Effect.provide(Node), Effect.timeout("30 seconds"));
};
