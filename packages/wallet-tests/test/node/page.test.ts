/** The documentation says of each wallet what the last run of its extension found, and no more. */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";
import { page } from "../../src/page.ts";
import type { Results } from "../../src/suite/results.ts";

const at = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const PAGE = at("../../apps/docs/src/content/docs/guides/what-wallets-do.mdx");
const START = "{/* Written by the tests of the wallets, from here */}\n\n";
const END = "\n\n{/* to here */}";

// The most used first, then as they come.
const ORDER = ["metamask", "rabby", "rainbow", "ambire"];

test("the page about wallets says what they were seen to do", async () => {
  const files = readdirSync(at("results")).map((file) => file.replace(/\.json$/, ""));
  expect(files.sort()).toEqual([...ORDER].sort());
  const wallets = ORDER.map(
    (file) => JSON.parse(readFileSync(at(`results/${file}.json`), "utf8")) as Results,
  );
  const [before, after] = readFileSync(PAGE, "utf8").split(START) as [string, string];
  const written = `${before}${START}${page(wallets)}${after.slice(after.indexOf(END))}`;
  await expect(written).toMatchFileSnapshot(PAGE);
});
