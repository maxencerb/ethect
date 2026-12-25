/** A table that outlives the programs that write it: what `Tx.sendOnce` keeps, by its key. */
import { Effect } from "effect";
import { Tx } from "../../src/index.ts";

export const table = () => {
  const rows = new Map<string, string>();
  const Table = Tx.Once.make({
    claim: (key, text) =>
      Effect.sync(() => {
        const there = rows.get(key);
        if (there === undefined) rows.set(key, text);
        return there;
      }),
    swap: (key, was, text) =>
      Effect.sync(() => {
        if (rows.get(key) !== was) return false;
        if (text === undefined) rows.delete(key);
        else rows.set(key, text);
        return true;
      }),
  });
  return { rows, Table };
};
