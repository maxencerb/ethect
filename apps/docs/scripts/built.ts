/**
 * The built site at its own address in a browser, with the headers that Cloudflare gives it. Nothing else
 * is there: the page asks nobody.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import type { BrowserContext } from "playwright";
import { SITE_URL } from "../site.mjs";

export const dist = join(import.meta.dirname, "../dist");

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
};

/** What `_headers` says of every file: the lines under `/*`. */
const headers = () => {
  const [, lines] = readFileSync(join(dist, "_headers"), "utf8").match(/^\/\*\n((?: {2}.*\n)+)/m)!;
  return Object.fromEntries(
    lines!
      .trimEnd()
      .split("\n")
      .map((line) => [
        line.slice(0, line.indexOf(":")).trim(),
        line.slice(line.indexOf(":") + 1).trim(),
      ]),
  );
};

export const serve = async (context: BrowserContext): Promise<void> => {
  const forEach = headers();
  await context.route("**/*", (route) => {
    const { origin, pathname } = new URL(route.request().url());
    const path = join(dist, decodeURIComponent(pathname));
    const file = existsSync(path) && statSync(path).isDirectory() ? join(path, "index.html") : path;
    if (origin !== SITE_URL) return route.abort();
    const isThere = existsSync(file);
    return route.fulfill({
      status: isThere ? 200 : 404,
      body: readFileSync(isThere ? file : join(dist, "404.html")),
      headers: {
        ...forEach,
        "content-type": types[isThere ? extname(file) : ".html"] ?? "application/octet-stream",
      },
    });
  });
};
