import type { Source } from "../Source.ts";
import * as Given from "./given.ts";

/**
 * The past in ranges, then the logs of each block `Block.watch` gives, read by the hash of the
 * block. A range that starts at or before a block that was given replaces what it held.
 */
export const polling: Source = Given.source(Given.read);
