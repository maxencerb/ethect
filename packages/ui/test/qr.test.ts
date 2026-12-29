import { expect, test } from "vite-plus/test";
import jsqr from "jsqr";
import { rowsOf } from "../src/internal/look/qr.ts";

/** What a camera reads in the rows of a code, with a margin of four around them, at two pixels a module. */
const read = (rows: ReadonlyArray<string>) => {
  const size = (rows.length + 8) * 2;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let at = 0; at < size * size; at++) {
    const row = rows[(Math.floor(at / size) >> 1) - 4];
    if (row?.[((at % size) >> 1) - 4] === "1") pixels.fill(0, at * 4, at * 4 + 3);
  }
  return jsqr.default(pixels, size, size, { inversionAttempts: "dontInvert" })?.data;
};

const link =
  "wc:1743646e0dececa86ee49c9b11794006848272cb7c978d75e973174e99474bf5@2?expiryTimestamp=1767225600&relay-protocol=irn&symKey=8f01097ec8237e49eafcbcde26d8060922ca85c7f04bbba0b9f470a8bdb4d790";

test("the link of a wallet is read in its code, which is 65 by 65", () => {
  const rows = rowsOf(link)!;
  expect(rows.map((row) => row.length)).toEqual(Array(65).fill(65));
  expect(read(rows)).toBe(link);
});

/** How many bytes the versions 12 to 40 hold with level Q: table 7 of ISO/IEC 18004. */
const table = [
  203, 241, 258, 292, 322, 364, 394, 442, 482, 509, 565, 611, 661, 715, 751, 805, 868, 908, 982,
  1030, 1112, 1168, 1228, 1283, 1351, 1423, 1499, 1579, 1663,
];

test("each version holds what the standard says, and is read when it is full", () => {
  for (const [at, bytes] of table.entries()) {
    const text = Array.from({ length: bytes }, (_, i) =>
      String.fromCharCode(33 + ((i * 7919) % 90)),
    ).join("");
    const rows = rowsOf(text)!;
    expect(rows).toHaveLength(17 + 4 * (12 + at));
    expect(read(rows)).toBe(text);
  }
  expect(rowsOf("a".repeat(1664))).toBeUndefined();
});

test("letters that are not Latin are read", () => {
  expect(read(rowsOf("محفظة é 🦊")!)).toBe("محفظة é 🦊");
});
