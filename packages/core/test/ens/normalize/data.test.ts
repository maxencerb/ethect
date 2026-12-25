import { assert, describe, it } from "@effect/vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { asReference, generate, read, source } from "../../../scripts/ens-data.ts";
import * as Data from "../../../src/ens/normalize/data.ts";

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** What the validation set says it was validated with: the first entry of its file. */
interface Validated {
  readonly version: string;
  readonly unicode: string;
  readonly spec_hash: string;
  readonly ens_hash_base64: string;
  readonly nf_hash_base64: string;
}

const [validated] = read<ReadonlyArray<Validated>>("tests.json");

/** The numbers our tables are written from, compressed as the reference compresses its own. */
const tables = asReference();

describe("the tables of ENSIP-15", () => {
  it("what is checked in is what the data files give", () => {
    const { path, content } = generate();
    assert.strictEqual(
      readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8"),
      content,
      `${path} is not what the data files give: run scripts/ens-data.ts`,
    );
  });

  it("they are the tables the validation set was validated with", () => {
    assert.strictEqual(validated!.version, source.version);
    assert.strictEqual(validated!.unicode.split(" ")[0], "17.0.0");
    assert.strictEqual(validated!.spec_hash, source.files["spec.json"].sha256);
    assert.strictEqual(sha256(tables.rules), validated!.ens_hash_base64);
    assert.strictEqual(sha256(tables.forms), validated!.nf_hash_base64);
  });

  it("they are, byte for byte, the tables the reference implementation ships", () => {
    // its two tables are text in the module it builds, made of the numbers ours are written with
    const shipped = readFileSync(
      fileURLToPath(import.meta.resolve("@adraffy/ens-normalize")),
      "utf8",
    );
    const theirs = [...shipped.matchAll(/^var COMPRESSED(?:\$1)? = '([A-Za-z0-9+/]+)';$/gm)].map(
      ([, table]) => table,
    );
    assert.strictEqual(theirs.length, 2);
    assert.deepStrictEqual(new Set(theirs), new Set([tables.rules, tables.forms]));
    assert.deepStrictEqual(Data.fenced.length, 3);
    assert.strictEqual(Data.maxMarks, 4);
  });
});
