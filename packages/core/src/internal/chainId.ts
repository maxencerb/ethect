import { Deferred, Effect, Exit } from "effect";
import { chainId as ethChainId } from "../rpc/namespaces/eth/client.ts";
import { type Error, Transport } from "../transport/service.ts";
import { ask } from "./ask.ts";
import { chainOf } from "./chain.ts";

/** What each transport answered, or is being asked. */
const answers = new WeakMap<Transport["Service"], Effect.Effect<number, Error>>();

/**
 * The chain id of the transport in context. A transport given for a chain, by
 * `Transport.layer` or `Transport.chains`, is on that chain: it is not asked.
 * Any other is asked once (`eth_chainId`) and the answer is kept for as long
 * as the transport lives. A failure is not kept: the next caller asks again.
 */
export const chainId: Effect.Effect<number, Error, Transport> = Transport.use((transport) => {
  const chain = chainOf(transport);
  if (chain !== undefined) return Effect.succeed(chain.id);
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
