import { readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";

// Each app has all it needs, so that its folder can be copied: some files are in several of them.
const pages = ["swap", "morpho-deposit"];
const all = [...pages, "bridge", "treasury"];
const copies: ReadonlyArray<readonly [file: string, apps: ReadonlyArray<string>]> = [
  ["src/activity.ts", pages],
  ["src/pending.ts", pages],
  ["src/ethect.ts", pages],
  ["src/Status.tsx", pages],
  ["src/WalletPicker.tsx", [...pages, "bridge"]],
  ["src/live.ts", [...pages, "treasury"]],
  ["src/hooks.ts", all],
  ["src/main.tsx", [...all, "connect"]],
];

describe("a file that several apps have", () => {
  for (const [file, [first, ...others]] of copies) {
    it(`is the same in each: ${file}, ${[first, ...others].join(", ")}`, () => {
      const read = (app: string) =>
        readFileSync(new URL(`../../${app}/${file}`, import.meta.url), "utf8");
      for (const app of others) assert.strictEqual(read(app), read(first!), `${app}, ${first}`);
    });
  }
});
