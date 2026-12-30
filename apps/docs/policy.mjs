// @ts-check
// What a page of the site may run: its own files, and the scripts that the build wrote in a page. Starlight
// and Astro write a few in each one, and `public/_headers` cannot know them. So the build adds the hash of
// each to the `script-src` that is there, and a script that anybody else brings in is refused.
//
// Astro can do it too (`security.csp`), and leaves out the scripts that are `is:inline`: those of Starlight
// would have to be hashed by hand, again at each upgrade. `check:pages` opens the site with this policy.
import { createHash } from "node:crypto";
import { glob, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

/** A script written in a page. The code that a page shows has its quotes escaped, and is none. */
export const SCRIPTS = /<script((?: [\w-]+(?:="[^"]*")?)*)>([\s\S]*?)<\/script>/g;
const PLACE = "script-src 'self'";

/** @returns {import('astro').AstroIntegration} */
export const policy = () => ({
  name: "ethect:policy",
  hooks: {
    "astro:build:done": async ({ dir, logger }) => {
      const hashes = new Set();
      for await (const page of glob("**/*.html", { cwd: fileURLToPath(dir) }))
        for (const [, attributes, script] of (await readFile(new URL(page, dir), "utf8")).matchAll(
          SCRIPTS,
        ))
          if (!attributes?.includes(" src="))
            hashes.add(
              `'sha256-${createHash("sha256")
                .update(script ?? "")
                .digest("base64")}'`,
            );
      const file = new URL("_headers", dir);
      const headers = await readFile(file, "utf8");
      if (!headers.includes(PLACE)) throw new Error(`public/_headers: it has no "${PLACE}"`);
      await writeFile(file, headers.replace(PLACE, [PLACE, ...[...hashes].sort()].join(" ")));
      logger.info(`${hashes.size} scripts of the pages in _headers`);
    },
  },
});
