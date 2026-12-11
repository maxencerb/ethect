/**
 * ENS names: ENSIP-15 normalisation and the namehash. ethect ports the
 * reference implementation (`@adraffy/ens-normalize`, which viem and ox use)
 * into `src/ens/normalize`; both functions are internal to `@ethect/core/ens`
 * and imported from `dist` here.
 *
 *   cd packages/bench && vpx src/speed/ens.bench.ts
 *
 * Groups whose name says `×N` time N operations per sample.
 */
import { Result } from "effect";
import { Ens as OxEns } from "ox";
import { namehash, normalize } from "viem/ens";
import { namehash as ethectNamehash } from "../../../core/dist/ens/name.mjs";
import { normalize as ethectNormalize } from "../../../core/dist/ens/normalize/normalize.mjs";
import { compare } from "../harness.ts";
import { times } from "./fixtures/data.ts";

const FILE = "ens";
const cp = (...points: ReadonlyArray<number>) => String.fromCodePoint(...points);

// Written from code points, so that no invisible character hides in the source.
const names: ReadonlyArray<readonly [label: string, name: string]> = [
  ["ASCII lowercase", "vitalik.eth"],
  ["ASCII mixed case", "Vitalik.ETH"],
  ["four labels", "pay.wallet.vitalik.eth"],
  ["Latin with accents", `${cp(0xf1)}and${cp(0xfa)}.eth`],
  ["Greek", `${cp(0x3b5, 0x3bb, 0x3bb, 0x3b7, 0x3bd, 0x3b9, 0x3ba, 0x3ac)}.eth`],
  ["Cyrillic", `${cp(0x43f, 0x440, 0x438, 0x432, 0x435, 0x442)}.eth`],
  ["Han", `${cp(0x4e2d, 0x6587)}.eth`],
  ["emoji ZWJ sequence", `${cp(0x1f3f3, 0xfe0f, 0x200d, 0x1f308)}.eth`],
  ["three emoji", `${cp(0x1f4a9, 0x1f4a9, 0x1f4a9)}.eth`],
];

for (const [label, name] of names) {
  await compare(
    FILE,
    `normalize ${label} ×100`,
    {
      ethect: times(100, () => Result.getOrThrow(ethectNormalize(name))),
      viem: times(100, () => normalize(name)),
      ox: times(100, () => OxEns.normalize(name)),
    },
    { same: (value) => value },
  );
}

for (const name of ["vitalik.eth", "pay.wallet.vitalik.eth"]) {
  await compare(
    FILE,
    `namehash ${name} ×100`,
    {
      ethect: times(100, () => ethectNamehash(name)),
      viem: times(100, () => namehash(name)),
      ox: times(100, () => OxEns.namehash(name)),
    },
    { same: (value) => value },
  );
}
