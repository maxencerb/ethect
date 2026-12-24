import { assert } from "@effect/vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Where the modules of the package are. */
export const src = fileURLToPath(new URL("../../src/", import.meta.url));

const pathsIn = (file: string, source: string): ReadonlyArray<string> =>
  [...source.matchAll(/from "(\.[^"]+)"/g)].map(([, path]) => resolve(dirname(file), path!));

/** The modules of the package a module imports, types included: the paths its `from "./…"` name. */
export const importsOf = (file: string): ReadonlyArray<string> =>
  pathsIn(file, readFileSync(file, "utf8"));

/** The same without `import type` and `export type`, which are erased: a bundler never sees them. */
const loadedBy = (file: string): ReadonlyArray<string> =>
  pathsIn(file, readFileSync(file, "utf8").replaceAll(/^(?:import|export) type [^;]*;/gm, ""));

/** Every module an entry point loads, by path from `src/`. */
export const reachedFrom = (entry: string): ReadonlySet<string> => {
  const reached = new Set<string>();
  const pending = [resolve(src, entry)];
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (reached.has(file)) continue;
    assert.isTrue(existsSync(file), `${file} is imported and is not there`);
    reached.add(file);
    pending.push(...loadedBy(file));
  }
  return new Set([...reached].map((file) => relative(src, file)));
};
