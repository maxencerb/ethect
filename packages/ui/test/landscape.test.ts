import { readFileSync } from "node:fs";
import { expect, it } from "vite-plus/test";
import type { Address } from "@ethect/core";
import { landscape } from "../src/internal/look/landscape.ts";

/** The pictures that these addresses were given first. An account keeps its own for good. */
const given = JSON.parse(
  readFileSync(new URL("./landscapes.json", import.meta.url), "utf8"),
) as Record<Address.Address, string>;

/** The colour of each of the 32 by 32 points of a picture that is made of squares. */
const pointsOf = (svg: string): ReadonlyArray<string> => {
  const points = Array<string>(32 * 32).fill("");
  for (const [, fill, d, transform = ""] of svg.matchAll(
    /<path fill="#(\w+)" d="([^"]*)"(?: transform="([^"]*)")?/g,
  )) {
    const [, right = "0", down = "0"] = /translate\((\S+) (\S+)\)/.exec(transform) ?? [];
    const isTurned = transform.includes("scale(-1");
    // A point is inside when an odd number of the sides that go up or down are on its left.
    const sides: Array<readonly [x: number, top: number, bottom: number]> = [];
    let [x, y, startX, startY] = [0, 0, 0, 0];
    const goes = (to: number) => {
      sides.push([x, Math.min(y, to), Math.max(y, to)]);
      y = to;
    };
    for (const [, command, numbers] of d!.matchAll(/([MHVhvz])([^MHVhvz]*)/g)) {
      const [one = 0, two = 0] = (numbers!.match(/-?\d+/g) ?? []).map(Number);
      if (command === "M") [x, y, startX, startY] = [one, two, one, two];
      if (command === "H") x = one;
      if (command === "h") x += one;
      if (command === "V") goes(one);
      if (command === "v") goes(y + one);
      if (command === "z") {
        x = startX;
        goes(startY);
      }
    }
    for (let at = 0; at < points.length; at++) {
      const across = (at % 32) + 0.5 - Number(right);
      const from = isTurned ? -across : across;
      const top = Math.floor(at / 32) + 0.5 - Number(down);
      const left = sides.filter(([x, high, low]) => x < from && high < top && top < low);
      if (left.length % 2 === 1) points[at] = fill!.toLowerCase();
    }
  }
  return points;
};

it.each(Object.entries(given))("%s keeps its landscape", (address, svg) => {
  const points = pointsOf(landscape(address as Address.Address));
  expect(points).not.toContain("");
  expect(new Set(points).size).toBe(7);
  expect(points).toEqual(pointsOf(svg));
});

it("the letters of an address may be large or small", () => {
  const [address] = Object.keys(given) as [Address.Address];
  const large = `0x${address.slice(2).toUpperCase()}` as Address.Address;
  expect(landscape(large)).toBe(landscape(address));
});
