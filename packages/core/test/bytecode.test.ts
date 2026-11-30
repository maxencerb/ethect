import { assert, describe, it } from "@effect/vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { generate, hasForge, written } from "../scripts/bytecode.ts";

const root = new URL("..", import.meta.url);

// Without Foundry the constants are taken as they are: they are checked in for that.
describe.skipIf(!hasForge())("bytecode", () => {
  it("what is checked in is what the sources compile to", { timeout: 120_000 }, () => {
    const modules = generate();
    for (const { path, content } of modules) {
      assert.strictEqual(
        readFileSync(fileURLToPath(new URL(path, root)), "utf8"),
        content,
        `${path} is not what its source compiles to: run scripts/bytecode.ts`,
      );
    }
    // and nothing is left of a source that is gone
    assert.deepStrictEqual(written(), modules.map(({ path }) => path).toSorted());
  });
});
