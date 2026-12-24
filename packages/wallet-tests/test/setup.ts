/**
 * One folder for all a run writes for itself: the profiles, and what Playwright and Chromium keep
 * beside them. It goes when the run ends. A run that is stopped may not get there, so each run
 * also removes the folders of those that are gone, and what they were making in the cache.
 */
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import * as Cache from "../src/extension/Cache.ts";

// Not the folder of the system, whose path is long on a Mac: Chromium opens a socket in here, and
// the path of a socket is a hundred characters at most.
const PARENT = "/tmp";
const PREFIX = "ethect-wallets-";

const runs = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Of someone else, and there.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

const remove = (folder: string) => {
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Someone else's, or a browser is still closing in it: the next run removes it.
  }
};

/** Removes the folders that start with a prefix and the id of a process, once it is gone. */
const sweep = (parent: string, prefix: string) => {
  for (const name of readdirSync(parent))
    if (name.startsWith(prefix) && !runs(Number.parseInt(name.slice(prefix.length))))
      remove(join(parent, name));
};

export default () => {
  sweep(PARENT, PREFIX);
  if (existsSync(Cache.root)) sweep(Cache.root, Cache.MAKING);
  const folder = join(PARENT, `${PREFIX}${process.pid}`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  // The tests run in processes started after this one, which have it from here.
  process.env["TMPDIR"] = folder;
  const done = () => remove(folder);
  process.once("exit", done);
  return done;
};
