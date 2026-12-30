import { Effect, Stream } from "effect";
import * as Block from "../chain/Block.ts";
import { asked } from "../chain/retry.ts";
import type * as Ev from "../contract/Ev.ts";
import { hereNow } from "../internal/onChain.ts";
import type { Error, Transport } from "../transport/service.ts";
import { Staying } from "../transport/staying.ts";

/**
 * A stream of events, on one chain and at the pace of its options: they set the references of the
 * blocks. Over a wallet given for no chain, it is of the chain the wallet is on as it starts. The
 * events of the next one are of another contract at the same address.
 */
export const paced = <A, E, R>(
  stream: Stream.Stream<A, E, R>,
  { interval, retry }: Pick<Ev.WatchOptions<Ev.Any>, "interval" | "retry">,
): Stream.Stream<A, E | Error, R | Transport> => {
  const here = Stream.unwrap(
    Effect.map(asked(hereNow), (chain) => Stream.provideService(stream, Staying, chain)),
  );
  const timed =
    interval === undefined ? here : Stream.provideService(here, Block.Interval, interval);
  return retry === undefined ? timed : Stream.provideService(timed, Block.Retry, retry);
};
