import { Effect, Exit } from "effect";
import { chainId as ethChainId } from "../rpc/namespaces/eth/client.ts";
import { hereOf } from "../transport/here.ts";
import { type Error, Transport } from "../transport/service.ts";
import { ask } from "./ask.ts";
import { chainOf, moving } from "./chain.ts";
import { shared } from "./shared.ts";

/** What asks each transport that was given for no chain. */
const questions = new WeakMap<Transport["Service"], Effect.Effect<Effect.Effect<number, Error>>>();

/**
 * Reads the chain id of the transport in context. A transport given for a chain, by
 * `Transport.layer` or `Transport.chains`, is on that chain once its node was
 * checked: whoever asks waits for the check, and nothing is sent after it. A
 * node on another chain fails with `WrongChain`.
 *
 * Any other is asked once (`eth_chainId`) and the answer is kept for as long
 * as the transport lives. A failure is not kept: the next caller asks again.
 *
 * A wallet given for no chain is asked each time: its user moves it, and not every wallet says
 * so. Its answer is shared by those who ask while it is on its way, and kept no longer.
 */
export const chainId: Effect.Effect<number, Error, Transport> = Transport.use((transport) => {
  const chain = chainOf(transport);
  if (chain !== undefined) return Effect.as(hereOf(transport) ?? Effect.void, chain.id);
  let question = questions.get(transport);
  if (question === undefined) {
    question = shared(
      Effect.provideService(ask(ethChainId()), Transport, transport),
      (exit) => Exit.isSuccess(exit) && !moving(transport),
    );
    questions.set(transport, question);
  }
  return Effect.flatten(question);
});
