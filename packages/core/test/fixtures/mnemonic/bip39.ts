/**
 * The test vectors of BIP-39, as they are published, compressed. The specification names both:
 *
 * - `vectors.json`, 24 phrases in each language, whose passphrase is `TREZOR`. MIT licence,
 *   Copyright (c) 2013-2016 Pavol Rusnak.
 *   https://github.com/trezor/python-mnemonic/blob/b57a5ad77a981e743f4167ab2f7927a55c1e82a8/vectors.json
 * - `test_JP_BIP39.json`, 24 phrases in Japanese, whose passphrase has characters that NFKD
 *   takes apart. Public domain.
 *   https://github.com/bip32JP/bip32JP.github.io/blob/5a43706289c55473c120e552244f6de348d0035b/test_JP_BIP39.json
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { Hex } from "../../../src/index.ts";

/** Random bytes, their phrase, its seed under a passphrase, and the root key of that seed. */
export interface Vector {
  readonly entropy: Hex.Hex;
  readonly phrase: string;
  readonly passphrase: string;
  readonly seed: Hex.Hex;
  readonly xprv: string;
}

const read = (file: string): unknown =>
  JSON.parse(gunzipSync(readFileSync(new URL(`${file}.gz`, import.meta.url))).toString("utf8"));

type Row = readonly [entropy: string, phrase: string, seed: string, xprv: string];

/** The vectors of each language, by the name of its file in the BIP. */
export const vectors = Object.fromEntries(
  Object.entries(read("vectors.json") as Record<string, ReadonlyArray<Row>>).map(
    ([language, rows]) => [
      language,
      rows.map(([entropy, phrase, seed, xprv]): Vector => ({
        entropy: `0x${entropy}`,
        phrase,
        passphrase: "TREZOR",
        seed: `0x${seed}`,
        xprv,
      })),
    ],
  ),
);

/** The vectors in Japanese, with a passphrase in Japanese. */
export const inJapanese = (read("test_JP_BIP39.json") as ReadonlyArray<Record<string, string>>).map(
  (row): Vector => ({
    entropy: `0x${row["entropy"]!}`,
    phrase: row["mnemonic"]!,
    passphrase: row["passphrase"]!,
    seed: `0x${row["seed"]!}`,
    xprv: row["bip32_xprv"]!,
  }),
);
