/**
 * A 32-byte word of contract storage: a slot's key, or the value it holds. It
 * may be written short (`"0x0"` for the first slot), as anvil also sends it,
 * and is always sent and read as the 32 bytes every node takes.
 */
import { Schema, SchemaGetter } from "effect";
import * as Hex from "../primitives/Hex.ts";

const WORD_REGEXP = /^0x[0-9a-f]{0,64}$/;
const expected = "at most 32 bytes of 0x-prefixed hex";

const Written = Schema.String.check(
  Schema.isPattern(new RegExp(WORD_REGEXP.source, "i"), {
    expected,
    // what the schema generates is in full, as what it reads and sends is
    arbitraryConstraint: { patterns: [{ source: "^0x[0-9a-f]{64}$", flags: "" }] },
  }),
).pipe(Schema.refine((value): value is Hex.Hex => value.startsWith("0x")));

const inFull = SchemaGetter.transform(
  (word: string) => `0x${word.slice(2).padStart(64, "0")}` as Hex.Hex,
);

export const schema = Hex.matching(WORD_REGEXP, expected).pipe(
  Schema.decodeTo(Written, { decode: inFull, encode: inFull }),
);
