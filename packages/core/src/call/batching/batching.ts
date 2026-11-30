import type { Duration, Layer } from "effect";
import { todoLayer } from "../../internal/todo.ts";
import type * as Address from "../../primitives/Address.ts";

/** How reads are merged into multicalls. */
export interface Batching {
  /** How long a group waits for more calls. Default 5 ms. */
  readonly window?: Duration.Input;
  readonly maxCalls?: number;
  readonly maxBytes?: number;
  /** The aggregator to call. Default Multicall3 at its usual address, deployless without it. */
  readonly multicall?: Address.Address | "deployless";
}

/** Tunes the multicall batching, or turns it off with `false`. */
export const batching: (options: Batching | false) => Layer.Layer<never> = () =>
  todoLayer("Call.batching");
