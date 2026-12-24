import { assert } from "@effect/vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Where the modules of the package are. */
export const src = fileURLToPath(new URL("../../src/", import.meta.url));

/** The modules of the package a module imports: the paths its `from "./…"` name. */
export const importsOf = (file: string): ReadonlyArray<string> =>
  [...readFileSync(file, "utf8").matchAll(/from "(\.[^"]+)"/g)].map(([, path]) =>
    resolve(dirname(file), path!),
  );

/** Every module an entry point reaches, by path from `src/`. */
export const reachedFrom = (entry: string): ReadonlySet<string> => {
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
