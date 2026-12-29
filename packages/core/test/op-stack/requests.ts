/** What a program asks its nodes, under the hand of a test: it fails, or dies, at a request. */
import { Context, Effect } from "effect";
import { Transport } from "../../src/index.ts";
import { Chains } from "../../src/transport/chains.ts";

export interface Request {
  readonly method: string;
  readonly params: unknown;
  /** Gives the answer of the node. The chain has what is sent once this ran. */
  readonly ask: Effect.Effect<any, Transport.Error>;
}

/** Runs each request of a program, on any of its chains, through `hand`. */
export const through =
  (hand: (request: Request) => Effect.Effect<any, Transport.Error>) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.updateService(program, Chains, (chains) => ({
      ...chains,
      get: (chainId) =>
        Effect.map(chains.get(chainId), (context) => {
          const inner = Context.get(context, Transport.Transport);
          const transport = Transport.Transport.of({
            ...inner,
            request: (method, params) =>
              // a transport of its own has to say its chain, which is no request of the program
              method === "eth_chainId"
                ? Effect.succeed(`0x${chainId.toString(16)}`)
                : hand({ method, params, ask: inner.request(method, params) }),
          });
          return Context.add(context, Transport.Transport, transport);
        }),
    }));
