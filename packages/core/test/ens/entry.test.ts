import { assert, describe, it } from "@effect/vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../../src/", import.meta.url));

/** The modules of the package a module imports: the paths its `from "./…"` name. */
const importsOf = (file: string): ReadonlyArray<string> =>
  [...readFileSync(file, "utf8").matchAll(/from "(\.[^"]+)"/g)].map(([, path]) =>
    resolve(dirname(file), path!),
  );

/** Every module an entry point reaches, by path from `src/`. */
const reachedFrom = (entry: string): ReadonlySet<string> => {
  const reached = new Set<string>();
  const pending = [resolve(src, entry)];
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (reached.has(file)) continue;
    assert.isTrue(existsSync(file), `${file} is imported and is not there`);
    reached.add(file);
    pending.push(...importsOf(file));
  }
  return new Set([...reached].map((file) => relative(src, file)));
};

// A bundler cannot ship what no import leads to: this holds whatever it shakes off.
describe("the entry points", () => {
  it.each(["index.ts", "op-stack.ts", "rpc.ts", "testing.ts"])(
    "%s reaches nothing of the names: neither the tables nor the lookups",
    (entry) => {
      const reached = [...reachedFrom(entry)];
      assert.isAbove(reached.length, 10);
      assert.deepStrictEqual(
        reached.filter((file) => file.startsWith("ens")),
        [],
      );
    },
  );

  it.each(["index.ts", "chains.ts", "ens.ts", "rpc.ts", "testing.ts"])(
    "%s reaches nothing of the bridges: an application that crosses none ships none of them",
    (entry) => {
      const reached = [...reachedFrom(entry)];
      assert.deepStrictEqual(
        reached.filter((file) => file.startsWith("op-stack")),
        [],
      );
    },
  );

  it("ens.ts reaches the tables, through the lookups", () => {
    const reached = reachedFrom("ens.ts");
    assert.isTrue(reached.has("ens/Ens.ts"));
    assert.isTrue(reached.has("ens/normalize/data.ts"));
  });

  // A program that exports what a lookup gives, and emits its declarations, has to name the types
  // of its signature. TypeScript names a type through a module that exports it and has a path of
  // its own: the transport and its failures are declared in a private file, so `Ens.ts` reaches
  // them through `Transport.ts`, which then is a file of any program that imports the names.
  it("Ens.ts names what its signatures hold through the public modules that export it", () => {
    const imported = importsOf(resolve(src, "ens/Ens.ts")).map((file) => relative(src, file));
    assert.include(imported, "transport/Transport.ts");
    assert.include(imported, "primitives/Address.ts");
  });

  it("the tables are read by the modules that normalise, and by no other", () => {
    const readers = [...reachedFrom("ens.ts")].filter((file) =>
      importsOf(resolve(src, file)).includes(resolve(src, "ens/normalize/data.ts")),
    );
    assert.deepStrictEqual(readers.toSorted(), [
      "ens/normalize/forms.ts",
      "ens/normalize/normalize.ts",
      "ens/normalize/rules.ts",
    ]);
  });
});
