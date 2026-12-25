/**
 * Signing something at a nonce, and handing it to the network: what is kept of it at its nonce, and
 * who tells the counter what became of it.
 */
import { Clock, Effect } from "effect";
import * as Lookout from "../../internal/lookout.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { toTheNode } from "./broadcast.ts";
import * as Counter from "./counter.ts";
import { deliver } from "./deliver.ts";
import * as Look from "./look.ts";

/** Where something is sent: `Counter.at`, or one that may send nothing, which is `undefined`. */
export type Place<N extends undefined> = <A extends Counter.Sent, E, R>(
  counter: Counter.Counter,
  nonce: number,
  sending: Counter.Sending<A, E, R>,
  count: number,
) => Effect.Effect<A | N, E, R>;

/** A transaction that is ready to leave. */
interface Signed {
  readonly hash: Hash.Hash;
  readonly raw: Hex.Hex;
  /** The last second it may be in a block, when it says one. */
  readonly until?: bigint | undefined;
}

/**
 * Hands over what `sign` gives. It is kept, to be sent again if the node forgets it, or never got
 * it: beside a later send, or by a wait on this transport. Not once a block is past `until`, the
 * last second it may be in one. It takes `count` nonces. `content` is what it does, when another may
 * be sent in its place.
 */
export const handed =
  <N extends undefined>(place: Place<N>) =>
  <E, R>(
    counter: Counter.Counter,
    nonce: number,
    sign: Effect.Effect<Signed, E, R>,
    content?: Hash.Hash,
    count = 1,
  ) =>
    Effect.gen(function* () {
      const shown = yield* toTheNode;
      /**
       * What is kept of it. In doubt, the next look sends it again if the node has not got it.
       */
      const kept = ({ hash, raw, until }: Signed, isTaken: boolean, now: number) => ({
        ...(content !== undefined && { content }),
        ...(until !== undefined && { until }),
        hash,
        ...(shown
          ? { raw, at: isTaken ? now : Number.NEGATIVE_INFINITY }
          : { raw: undefined, isTaken }),
      });
      yield* Lookout.leave({
        account: counter.account,
        chainId: counter.chainId,
        look: Look.ofWaits(counter),
        word: (asked, now) => Counter.word(counter, asked, now),
        at: (nonce) => Counter.hashesAt(counter, nonce),
        quiet: Look.quiet(counter),
        over: (over) => Counter.over(counter, over),
      });
      const sent = yield* place(
        counter,
        nonce,
        Effect.fnUntraced(function* (leaves) {
          const signed = yield* sign;
          leaves(kept(signed, false, 0));
          const { hash, doubt } = yield* deliver(signed);
          const now = yield* Clock.currentTimeMillis;
          return { ...kept({ ...signed, hash }, doubt === undefined, now), doubt };
        }),
        count,
      );
      if (sent === undefined) return sent;
      const { hash, doubt } = sent;
      if (doubt !== undefined) Counter.doubt(counter);
      return { hash, doubt };
    });
