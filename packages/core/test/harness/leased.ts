/**
 * The anvils of the suite: each stays up from one test to the next, which gets it as new. They are
 * those of `AnvilNode.layer({ reuse: true })`, on the platform of Node.
 */
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { AnvilNode } from "../../src/testing.ts";

/** An anvil for as long as the scope is open. It is a new one, for all that a test can see. */
export const make = (options?: AnvilNode.Options) =>
  Effect.provide(AnvilNode.make({ ...options, reuse: true }), NodeServices.layer);

/** {@link make}, as a layer. */
export const layer = (options?: AnvilNode.Options) =>
  Layer.effect(AnvilNode.AnvilNode)(make(options));
