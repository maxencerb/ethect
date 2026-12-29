import type { Address } from "@ethect/core";

/**
 * The colours, a row for each kind of day: the sky, its two lower bands, the sun, then the ridges,
 * the furthest first. A row that moves gives other pictures to the accounts that people know.
 */
const days = [
  "9e89fc ffb2bd ffdf97 fff5a9 8650d4 412977 261b54",
  "67bfef 8ce3e1 d6f9ca fffbd4 359f99 236480 183957",
  "ff9184 ffb576 ffda94 fff9d2 d95565 9e355c 4b204a",
  "211a61 444fae 8586ff fff3bd 6359bf 342885 13143e",
  "50ad7a 99e086 e5ef80 ffffb9 439d65 21604f 103e41",
  "ff8eb9 ffb1da ffe4ac fffbd0 db5f9e 953d85 4b2464",
  "65a5fb a3d8ff fff3d8 ffffff 5377c7 31418a 132454",
  "e99544 ffbc54 ffde94 fffdc6 c86447 814142 47243c",
  "402875 904da9 ec86ad fffac6 a64194 5e2774 241944",
  "19749d 37bbcf bdefea fffaec 187fac 17427e 102450",
  "ba9ee8 f09388 ffbf86 fffeb5 9c5eb8 603c84 351945",
  "425395 59aebb 99e995 fff3cc 1d8395 22566b 163247",
];

/** Where the sun is, from the left and from the top. */
const lefts = [16, 7, 12, 18, 10, 14, 6, 17];
const tops = [7, 5, 8, 6];

/** Clouds or stars, in the colour of the sun. */
const details = [
  "",
  "M6 9h2v1H6zM14 4h1v1h-1zM25 7h1v1h-1z",
  "M5 10h6v1H5zM7 9h3v1H7zM20 6h4v1h-4z",
  "M11 4h1v3h-1zM10 5h3v1h-3zM23 8h1v1h-1zM6 11h1v1H6z",
];

const ridges = [
  "M0 19h4v-3h3v-3h4v3h3v3h2v3h6v-2h4v-3h6v20H0z",
  "M0 21h7v2h4v2h7v-2h4v-2h3v-2h5v-3h2v20H0z",
  "M0 25h5v2h8v2h5v-2h7v-2h7v11H0z",
];

/** The landscape of an account, as SVG. The 20 bytes of its address are hashed, and the bits say what is in it. */
export const landscape = (address: Address.Address): string => {
  // FNV-1a, in 32 bits.
  let seed = 2166136261;
  for (let at = 2; at < 42; at += 2) {
    seed = Math.imul(seed ^ Number.parseInt(address.slice(at, at + 2), 16), 16777619);
  }
  seed = (seed ^ 0x4d8e8049) >>> 0;
  const bits = (from: number, count: number) => (seed >>> from) & ((1 << count) - 1);
  const [sky, middle, horizon, sun, ...grounds] = days[seed % days.length]!.split(" ");
  const fill = (colour: string | undefined, d: string, transform = "") =>
    `<path fill="#${colour}" d="${d}"${transform}/>`;
  const drawn = [
    fill(sky, "M0 0h32v32H0z"),
    fill(middle, `M0 ${9 + bits(9, 2)}h32v32H0z`),
    fill(horizon, `M0 ${15 + bits(11, 2)}h32v32H0z`),
    fill(sun, `M${lefts[bits(4, 3)]! + 2} ${tops[bits(7, 2)]}h6v2h2v6h-2v2h-6v-2h-2v-6h2z`),
    fill(sun, details[bits(22, 2)]!),
    ...ridges.map((ridge, at) => {
      // The two low bits lift a ridge, the third one turns it around.
      const move = bits(13 + 3 * at, 3);
      const turned = move > 3 ? `32 ${-(move & 3)})scale(-1 1` : `0 ${-move}`;
      return fill(grounds[at], ridge, ` transform="translate(${turned})"`);
    }),
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" shape-rendering="crispEdges">${drawn.join("")}</svg>`;
};
