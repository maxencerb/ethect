/** The head of the chain. */
import { Effect } from "effect";
import { Block } from "@ethect/core";

export const heads = Block.watch;

/** A refresh of my own: its types are written in my declarations. */
export const heights = Block.refresh((head) => Effect.succeed(head.number));
export const refreshed = <A, E, R>(run: Effect.Effect<A, E, R>) => Block.refresh(() => run);
