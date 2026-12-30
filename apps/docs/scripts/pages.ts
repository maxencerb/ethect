/**
 * What the scripts of the site read: its pages, and the `AGENTS.md` of each published package.
 */
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const contentDir = fileURLToPath(new URL("../src/content/docs", import.meta.url));
export const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

/** The file of every page, from `contentDir`: `guides/errors.mdx`. */
export const contentFiles = async (): Promise<Array<string>> =>
  (await readdir(contentDir, { recursive: true }))
    .filter((file) => /\.mdx?$/.test(file))
    .map((file) => file.replaceAll("\\", "/"))
    .sort();

/** The path of a page on the site: `rpc` for `rpc/index.mdx`, and nothing for the home page. */
export const slugOf = (file: string): string => file.replace(/(?:(?:^|\/)index)?\.mdx?$/, "");

/** Every page under an entry of the sidebar, in its order. */
export const slugsOf = (item: unknown): Array<string> => {
  if (typeof item !== "object" || item === null) return [];
  if ("slug" in item && typeof item.slug === "string") return [item.slug];
  return "items" in item && Array.isArray(item.items) ? item.items.flatMap(slugsOf) : [];
};

/** What an agent reads in each published package. */
export const agents = ["core", "ui", "walletconnect"].map((name) =>
  join(repoRoot, "packages", name, "AGENTS.md"),
);
