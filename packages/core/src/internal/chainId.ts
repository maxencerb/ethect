import { Deferred, Effect, Exit } from "effect";
import { chainId as ethChainId } from "../rpc/namespaces/eth/client.ts";
import { type Error, Transport } from "../transport/service.ts";
import { ask } from "./ask.ts";

/** What each transport answered, is being asked, or was said to be on. */
const answers = new WeakMap<Transport["Service"], Effect.Effect<number, Error>>();

/**
 * Says which chain a transport is on, so that it is never asked: under
 * `Transport.chains` the key a transport is given under is its chain id.
 */
export const register = (transport: Transport["Service"], id: number): void => {
  answers.set(transport, Effect.succeed(id));
};

/**
 * The chain id of the transport in context. The node is asked once
 * (`eth_chainId`) and the answer is kept for as long as the transport lives.
 * A failure is not kept: the next caller asks again.
 */
export const chainId: Effect.Effect<number, Error, Transport> = Transport.use((transport) => {
  const known = answers.get(transport);
  if (known !== undefined) return known;
  const answer = Deferred.makeUnsafe<number, Error>();
  answers.set(transport, Deferred.await(answer));
  // The request is no caller's own: one who gives up does not take the answer from the others.
  return ask(ethChainId()).pipe(
    Effect.provideService(Transport, transport),
    Effect.onExit((exit) => {
      if (Exit.isFailure(exit)) answers.delete(transport);
      return Deferred.done(answer, exit);
    }),
    Effect.forkDetach,
    Effect.andThen(Deferred.await(answer)),
  );
});
