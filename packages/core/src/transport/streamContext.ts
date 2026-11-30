import { Channel, type Context, Effect, Stream } from "effect";

/**
 * A stream run in the context `f` makes of the one around it, and in nothing else.
 *
 * `Stream.updateContext` adds what `f` gives to the context around the stream, so a service
 * that `f` left out is still there. Here it is gone: this is `Effect.updateContext`, around
 * the making of the stream and around each pull of it.
 */
export const inContext =
  <R, R2>(f: (outside: Context.Context<R2>) => Context.Context<R>) =>
  <A, E>(self: Stream.Stream<A, E, R>): Stream.Stream<A, E, R2> =>
    Stream.fromChannel(
      Channel.fromTransform((upstream, scope) =>
        Effect.map(
          Effect.updateContext(Channel.toTransform(Stream.toChannel(self))(upstream, scope), f),
          Effect.updateContext(f),
        ),
      ),
    );
