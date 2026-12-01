import { Layer } from "effect";
import type { Batching } from "../Call.ts";
import { direct } from "../direct.ts";
import { Reader } from "../Reader.ts";
import { make } from "./reader.ts";

// Declared in the file of its module, `Call`.
export type { Batching } from "../Call.ts";

/** Tunes the multicall batching, or turns it off with `false`. */
export const batching = (options: Batching | false): Layer.Layer<never> =>
  Layer.succeed(Reader)(options === false ? direct : make(options));
