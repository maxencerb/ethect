import { type Duration, Layer } from "effect";
import type * as Address from "../../primitives/Address.ts";
import { direct } from "../direct.ts";
import { Reader } from "../Reader.ts";
import { make } from "./reader.ts";

/** How reads are merged into multicalls. */
export interface Batching {
  /** How long a group waits for more calls. Default 5 ms. */
  readonly window?: Duration.Input;
  /** The most calls one `eth_call` carries. Default 1,000. */
  readonly maxCalls?: number;
  /** The most calldata one `eth_call` carries, in bytes. Default 256 KiB, which a thousand calls fit in. */
  readonly maxBytes?: number;
  /** The aggregator to call. Default Multicall3 at its usual address, deployless without it. */
  readonly multicall?: Address.Address | "deployless";
}

/** Tunes the multicall batching, or turns it off with `false`. */
export const batching = (options: Batching | false): Layer.Layer<never> =>
  Layer.succeed(Reader)(options === false ? direct : make(options));
