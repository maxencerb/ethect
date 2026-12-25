import { Stream } from "effect";
import * as Block from "../chain/Block.ts";
import type * as Ev from "../contract/Ev.ts";

/** A stream of events at the pace of its options: they set the references of the blocks. */
export const paced = <A, E, R>(
  stream: Stream.Stream<A, E, R>,
  { interval, retry }: Pick<Ev.WatchOptions<Ev.Any>, "interval" | "retry">,
): Stream.Stream<A, E, R> => {
  const asked =
    interval === undefined ? stream : Stream.provideService(stream, Block.Interval, interval);
  return retry === undefined ? asked : Stream.provideService(asked, Block.Retry, retry);
};
