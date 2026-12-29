/**
 * The QR code of a text, as ISO/IEC 18004 has it: in bytes, with the error correction of level Q,
 * which reads a code whose middle is under a logo.
 */

/** The link of a wallet fits in this version, so the codes of all wallets have one grain: 65 by 65. */
const FIRST = 12;
/** From that version to the last one, 40: the bytes of correction in a block, and how many blocks. */
const CORRECTION =
  "26 24 20 30 24 28 28 26 30 28 30 30 30 30 28 30 30 30 30 30 30 30 30 30 30 30 30 30 30";
const BLOCKS =
  "10 12 16 12 17 16 18 21 20 23 23 25 27 29 34 34 35 38 40 43 45 48 51 53 56 59 62 65 68";
const inVersion = (table: string, version: number) => Number(table.split(" ")[version - FIRST]);

/** Rows of modules: dark, light, or not given yet. */
type Square = Array<Array<boolean | undefined>>;

const bitOf = (value: number, at: number): boolean => ((value >>> at) & 1) === 1;

/** A value, and after it the bits that check it. */
const checked = (value: number, generator: number, length: number): number => {
  let rest = value;
  for (let at = 0; at < length; at++) {
    rest = (rest << 1) ^ ((rest >>> (length - 1)) * generator);
  }
  return (value << length) | rest;
};

/** Writes the level and the mask, twice: they are read before anything else is. */
const format = (square: Square, mask: number): void => {
  const end = square.length - 1;
  const bits = checked((3 << 3) | mask, 0x537, 10) ^ 0x5412;
  for (let at = 0; at < 15; at++) {
    const isDark = bitOf(bits, at);
    if (at < 8) {
      square[at < 6 ? at : at + 1]![8] = isDark;
      square[8]![end - at] = isDark;
    } else {
      square[8]![at < 9 ? 7 : 14 - at] = isDark;
      square[end - 14 + at]![8] = isDark;
    }
  }
  square[end - 7]![8] = true;
};

/** What a camera finds the code with, and its grid. It is the same in all the codes of a version. */
const frame = (version: number): Square => {
  const size = 17 + 4 * version;
  const square: Square = Array.from({ length: size }, () => Array(size).fill(undefined));
  /** Squares around a point, one in the other. They are dark, but for those that are named. */
  const target = (x: number, y: number, radius: number, ...light: ReadonlyArray<number>) => {
    for (let down = -radius; down <= radius; down++) {
      for (let right = -radius; right <= radius; right++) {
        const row = square[y + down];
        if (row !== undefined && x + right >= 0 && x + right < size) {
          row[x + right] = !light.includes(Math.max(Math.abs(down), Math.abs(right)));
        }
      }
    }
  };
  for (let at = 0; at < size; at++) square[6]![at] = square[at]![6] = at % 2 === 0;
  target(3, 3, 4, 2, 4);
  target(size - 4, 3, 4, 2, 4);
  target(3, size - 4, 4, 2, 4);
  const count = Math.floor(version / 7) + 2;
  // Version 32 is the one that the rule does not give.
  const step = version === 32 ? 26 : 2 * Math.ceil((size - 13) / (2 * count - 2));
  const middles = Array.from({ length: count }, (_, at) =>
    at === 0 ? 6 : size - 7 - (at - 1) * step,
  );
  for (const x of middles) {
    for (const y of middles) {
      const isCorner = Math.min(x, y) === 6 && [6, size - 7].includes(Math.max(x, y));
      if (!isCorner) target(x, y, 2, 1);
    }
  }
  const about = checked(version, 0x1f25, 12);
  for (let at = 0; at < 18; at++) {
    const near = Math.floor(at / 3);
    const far = size - 11 + (at % 3);
    square[near]![far] = square[far]![near] = bitOf(about, at);
  }
  format(square, 0);
  return square;
};

/** Multiplies in the field of 256 elements that the bytes of correction are counted in. */
const times = (a: number, b: number): number => {
  let product = 0;
  for (let at = 7; at >= 0; at--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d) ^ (bitOf(b, at) ? a : 0);
  }
  return product;
};

/** The bytes that a block is mended with. */
const correction = (block: ReadonlyArray<number>, count: number): Array<number> => {
  const generator = Array<number>(count).fill(0).with(-1, 1);
  for (let step = 0, root = 1; step < count; step++, root = times(root, 2)) {
    for (let at = 0; at < count; at++) {
      generator[at] = times(generator[at]!, root) ^ (generator[at + 1] ?? 0);
    }
  }
  let rest = generator.map(() => 0);
  for (const byte of block) {
    const factor = byte ^ rest[0]!;
    rest = generator.map((value, at) => (rest[at + 1] ?? 0) ^ times(value, factor));
  }
  return rest;
};

/** The text in blocks, each with its correction, and a byte of each block in turn. */
const written = (text: Uint8Array, total: number, version: number): Array<number> => {
  const blocks = inVersion(BLOCKS, version);
  const count = inVersion(CORRECTION, version);
  const room = total - blocks * count;
  const hex = [...text].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  // Half a byte for the kind of text, two bytes for its length, and half a byte for its end.
  const data = `4${text.length.toString(16).padStart(4, "0")}${hex}0`
    .match(/../g)!
    .map((byte) => Number.parseInt(byte, 16));
  while (data.length < room) data.push(0xec, 0x11);
  // The last blocks have one byte more, where the bytes do not divide.
  const least = Math.floor(room / blocks);
  const longer = blocks - (room % blocks);
  const cut = Array.from({ length: blocks }, (_, at) => {
    const from = at * least + Math.max(0, at - longer);
    return data.slice(from, from + least + (at < longer ? 0 : 1));
  });
  const mended = cut.map((block) => correction(block, count));
  return [
    ...Array.from({ length: least + 1 }, (_, at) => cut.flatMap((block) => block[at] ?? [])),
    ...Array.from({ length: count }, (_, at) => mended.map((block) => block[at]!)),
  ].flat();
};

/** What is turned around in the drawing, so that nothing in it looks like the frame. */
const masks: ReadonlyArray<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** How hard a code is to read: long lines, blocks, what looks like a corner, too dark or too light. */
const penalty = (rows: ReadonlyArray<string>): number => {
  let points = 0;
  const columns = rows.map((_, at) => rows.map((row) => row[at]).join(""));
  for (const line of [...rows, ...columns]) {
    for (const [run] of line.matchAll(/(.)\1{4,}/g)) points += run.length - 2;
    points += 40 * [...`0000${line}0000`.matchAll(/(?=00001011101|10111010000)/g)].length;
  }
  for (const [y, row] of rows.slice(1).entries()) {
    for (let x = 1; x < row.length; x++) {
      const four = row.slice(x - 1, x + 1) + rows[y]!.slice(x - 1, x + 1);
      if (four === "0000" || four === "1111") points += 3;
    }
  }
  const all = rows.join("");
  const dark = all.replaceAll("0", "").length / all.length;
  return points + 10 * Math.floor(Math.abs(dark - 0.5) * 20);
};

/** Leaves out what would be under the logo: a square in the middle, as wide as the correction allows. */
const withRoom = (rows: ReadonlyArray<string>): ReadonlyArray<string> => {
  const middle = (rows.length - 1) / 2;
  const [from, to] = [Math.ceil(middle * 0.77), Math.ceil(middle * 1.23)];
  return rows.map((row, y) =>
    y < from || y >= to ? row : row.slice(0, from) + "0".repeat(to - from) + row.slice(to),
  );
};

/**
 * The rows of the code of a text, `1` where it is dark. Its middle is light: a logo lies there. None
 * for a text that no code can hold.
 */
export const rowsOf = (text: string): ReadonlyArray<string> | undefined => {
  const bytes = new TextEncoder().encode(text);
  for (let version = FIRST; version <= 40; version++) {
    const square = frame(version);
    const total = square.flat().filter((module) => module === undefined).length >>> 3;
    const room = total - inVersion(BLOCKS, version) * inVersion(CORRECTION, version);
    if (bytes.length + 3 > room) continue;
    const sent = written(bytes, total, version);
    // From the right to the left, two columns at a time, up and then down.
    const size = square.length;
    const bits = square.map(() => Array<boolean>(size).fill(false));
    let at = 0;
    for (let pair = 0; pair < (size - 1) / 2; pair++) {
      // The sixth column is in the frame.
      const right = size - 1 - 2 * pair - (pair >= (size - 7) / 2 ? 1 : 0);
      for (let step = 0; step < size; step++) {
        const y = pair % 2 === 0 ? size - 1 - step : step;
        for (const x of [right, right - 1]) {
          if (square[y]![x] !== undefined) continue;
          bits[y]![x] = bitOf(sent[at >>> 3] ?? 0, 7 - (at & 7));
          at++;
        }
      }
    }
    const drawn = masks.map((mask, index) => {
      format(square, index);
      return square.map((row, y) =>
        row.map((module, x) => ((module ?? bits[y]![x] !== mask(x, y)) ? "1" : "0")).join(""),
      );
    });
    const points = drawn.map(penalty);
    return withRoom(drawn[points.indexOf(Math.min(...points))]!);
  }
  return undefined;
};
