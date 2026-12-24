import { assert, describe, it } from "@effect/vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FrameTx } from "../../src/experimental.ts";

const src = fileURLToPath(new URL("../../src/", import.meta.url));

/** Every module an entry point reaches, by path from `src/`. */
const reachedFrom = (entry: string): ReadonlyArray<string> => {
  const reached = new Set<string>();
  const pending = [resolve(src, entry)];
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (reached.has(file)) continue;
    assert.isTrue(existsSync(file), `${file} is imported and is not there`);
    reached.add(file);
    for (const [, path] of readFileSync(file, "utf8").matchAll(/from "(\.[^"]+)"/g)) {
      pending.push(resolve(dirname(file), path!));
    }
  }
  return [...reached].map((file) => relative(src, file));
};

describe("what is experimental", () => {
  // A bundler cannot ship what no import leads to: this holds whatever it shakes off.
  it.each(["index.ts", "rpc.ts", "testing.ts", "ens.ts", "chains.ts"])(
    "%s reaches nothing of it",
    (entry) => {
      const reached = reachedFrom(entry);
      assert.isAbove(reached.length, 3);
      assert.deepStrictEqual(
        reached.filter((file) => file.startsWith("experimental")),
        [],
      );
    },
  );

  it("says so in the first sentence of each module, with the text it follows", () => {
    const modules = readdirSync(resolve(src, "experimental")).filter((name) =>
      name.endsWith(".ts"),
    );
    assert.lengthOf(modules, 4);
    for (const name of modules) {
      const [comment] = readFileSync(resolve(src, "experimental", name), "utf8").split("*/");
      const text = comment!.replaceAll(/\s*\n \* ?/g, " ");
      assert.include(text.slice(0, 220), "experimental", name);
      assert.include(text, FrameTx.spec.commit.slice(0, 8), name);
      assert.include(text, FrameTx.spec.date, name);
    }
  });
});
