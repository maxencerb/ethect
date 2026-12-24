import { Stream } from "effect";
import type { Source } from "../Source.ts";
import * as Given from "./given.ts";

/**
 * The past in ranges, then the logs of each block `Block.watch` gives, read by the hash of the
 * block. A range that starts at or before a block that was given replaces what it held.
 */
export const polling: Source = {
  logs: (asked) =>
    Stream.suspend(() => {
      const given = Given.from(asked.fromBlock);
      return Given.each(Given.read(asked, given), given);
    }),
};
