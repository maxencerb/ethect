/**
 * Another build of `@ethect/core`, as an application would install it: the tree is linked as
 * `node_modules/@ethect/core` of a folder made for it in the temporary directory, so that its
 * paths resolve through its own `package.json` `exports`. Gives the folder to resolve from.
 */
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const linked = (tree: string): string => {
  const id = createHash("sha256").update(resolve(tree)).digest("hex").slice(0, 12);
  const consumer = join(tmpdir(), "ethect-size", id);
  const link = join(consumer, "node_modules", "@ethect", "core");
  mkdirSync(dirname(link), { recursive: true });
  rmSync(link, { force: true });
  symlinkSync(resolve(tree), link);
  return consumer;
};
