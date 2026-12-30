import { readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";

// Each app has all it needs, so that its folder can be copied: some files are in several of them. They
// differ in one thing: what an app keeps in the browser is under its own name, as "swap:".
const pages = ["swap", "morpho-deposit"];
const all = [...pages, "bridge", "treasury", "sign-in", "gasless"];
const copies: ReadonlyArray<readonly [file: string, apps: ReadonlyArray<string>]> = [
  ["src/activity.ts", pages],
  ["src/pending.ts", pages],
  ["src/ethect.ts", pages],
  ["src/Status.tsx", pages],
  ["src/live.ts", [...pages, "treasury", "gasless"]],
  ["src/hooks.ts", all],
  ["src/main.tsx", [...all, "connect", "wallet"]],
];

describe("a file that several apps have", () => {
  for (const [file, [first, ...others]] of copies) {
    it(`is the same in each: ${file}, ${[first, ...others].join(", ")}`, () => {
      const read = (app: string) =>
        readFileSync(new URL(`../../${app}/${file}`, import.meta.url), "utf8").replace(
          `const PREFIX = "${app}:";`,
          `const PREFIX = "the app:";`,
        );
      for (const app of others) assert.strictEqual(read(app), read(first!), `${app}, ${first}`);
    });
  }
});
