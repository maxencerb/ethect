import { Effect, Layer, Stream } from "effect";

const notImplemented = (name: string) => new Error(`ethect: ${name} is not implemented yet`);

/** Stands for a function that a later package builds. Never published. */
export const todo = (name: string): Effect.Effect<never> => Effect.die(notImplemented(name));

/** The same for a stream. */
export const todoStream = (name: string): Stream.Stream<never> => Stream.die(notImplemented(name));

/** The same for a layer. It never gets built, so it stands for a layer of anything. */
export const todoLayer = (name: string): Layer.Layer<unknown> => Layer.effectContext(todo(name));

/** The same for a function that returns a plain value: with no error channel to fail in, it throws. */
export const todoSync = (name: string): never => {
  throw notImplemented(name);
};
