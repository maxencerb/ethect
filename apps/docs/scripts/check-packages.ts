/**
 * Packs each published package as a release does, and reads what an agent finds in it with no network:
 * `AGENTS.md`, `CLAUDE.md` and `docs/`. It fails when
 *
 * - a file that every package has is missing (`packages/core/scripts/tarball.ts`);
 * - `CLAUDE.md` is not `AGENTS.md`, byte for byte: some tools read one, some the other;
 * - an `AGENTS.md`, or a tarball, is larger than its limit of {@link LIMITS};
 * - a relative link of a page leads to no file of the tarball, or to no heading of it, or a link to
 *   the site leads to no page of it;
 * - an `AGENTS.md` names a file that is not there (`dist/WalletUi.d.mts`), or something a module does
 *   not have (`Tx.sendTwice`). Its programs are compiled by `check-snippets.ts`.
 *
 *   node scripts/check-packages.ts
 *
 * It needs a build of the packages.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { glob, readFile, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";

import { missingFrom } from "../../../packages/core/scripts/tarball.ts";
import { SITE_URL } from "../site.mjs";

/** Bytes: of `AGENTS.md`, which is read whole, and of the tarball, which every install downloads. */
const LIMITS = {
  core: { agents: 25_000, tarball: 1_400_000 },
  ui: { agents: 8_000, tarball: 170_000 },
  walletconnect: { agents: 8_000, tarball: 230_000 },
};

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const contentDir = fileURLToPath(new URL("../src/content/docs", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "ethect-packages-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

const run = (command: string, args: ReadonlyArray<string>, cwd: string): string => {
  const { error, status, stdout, stderr } = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (error !== undefined || status !== 0) {
    throw new Error(`${command} ${args.join(" ")}: ${error?.message ?? `${stdout}${stderr}`}`);
  }
  return stdout;
};

interface Packed {
  readonly folder: keyof typeof LIMITS;
  /** Where the tarball is unpacked. */
  readonly root: string;
  readonly files: ReadonlySet<string>;
  readonly bytes: number;
}

const pack = async (folder: keyof typeof LIMITS): Promise<Packed> => {
  const destination = join(scratch, folder);
  run("mkdir", ["-p", destination], scratch);
  run("bun", ["pm", "pack", "--destination", destination], join(repoRoot, "packages", folder));
  const [tarball = ""] = (await readdir(destination)).filter((file) => file.endsWith(".tgz"));
  const path = join(destination, tarball);
  run("tar", ["-xf", path, "-C", destination], scratch);
  const files = run("tar", ["-tf", path], scratch).trim().split("\n");
  return {
    folder,
    root: join(destination, "package"),
    files: new Set(files.map((file) => file.replace(/^package\//, ""))),
    bytes: (await stat(path)).size,
  };
};

const problems: Array<string> = [];

/** A page without its code, where a link or a heading is an example. */
const proseOf = (markdown: string) => markdown.replace(/^( *)(`{3,})[^]*?^\1\2 *$/gm, "");

/** The fragment of each heading, as GitHub and the site write it. A repeated one has a number. */
const headingsOf = (markdown: string): ReadonlySet<string> => {
  const seen = new Map<string, number>();
  const found = new Set<string>();
  for (const [, heading = ""] of proseOf(markdown).matchAll(/^#{1,6} (.+)$/gm)) {
    const slug = heading
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, "")
      .replaceAll(" ", "-");
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    found.add(count === 0 ? slug : `${slug}-${count}`);
  }
  return found;
};

const sitePages = new Set(
  (await readdir(contentDir, { recursive: true }))
    .filter((file) => /\.mdx?$/.test(file))
    .map((file) => file.replaceAll("\\", "/").replace(/(^|\/)?(index)?\.mdx?$/, "")),
);
const isOnSite = (path: string): boolean => {
  const slug = path.replace(/[#?].*$/, "").replace(/^\/|\/$|\.md$/g, "");
  return sitePages.has(slug) || /^llms(-\w+)?\.txt$/.test(slug);
};

const checkLinks = async ({ folder, root, files }: Packed): Promise<number> => {
  const pages = [...files].filter((file) => /^(AGENTS|README|docs\/.+)\.md$/.test(file));
  const texts = new Map(
    await Promise.all(
      pages.map(async (page) => [page, await readFile(join(root, page), "utf8")] as const),
    ),
  );
  let links = 0;
  for (const [page, text] of texts) {
    for (const [, target = ""] of proseOf(text).matchAll(/\]\(([^)\s]+)\)/g)) {
      links += 1;
      const at = `packages/${folder}/${page} links to ${target}`;
      if (target.startsWith(SITE_URL)) {
        if (!isOnSite(target.slice(SITE_URL.length)))
          problems.push(`${at}: the site has no such page`);
        continue;
      }
      if (/^[a-z]+:/.test(target)) continue;
      const [path = "", fragment] = target.split("#");
      const file = path === "" ? page : posix.join(posix.dirname(page), path);
      if (!files.has(file)) problems.push(`${at}: the tarball has no such file`);
      else if (fragment !== undefined && !headingsOf(texts.get(file) ?? "").has(fragment)) {
        problems.push(`${at}: ${file} has no such heading`);
      }
    }
  }
  return links;
};

/** The files and the names of the library that the prose of an `AGENTS.md` has between backquotes. */
const checkNames = async (packed: Packed, all: ReadonlyArray<Packed>) => {
  const { folder, root } = packed;
  const agents = proseOf(await readFile(join(root, "AGENTS.md"), "utf8"));
  const code = [...agents.matchAll(/`([^`\n]+)`/g)].map(([, text = ""]) => text);

  for (const path of code.filter((text) => /^(docs|dist)\//.test(text))) {
    let found = false;
    for (const each of all) for await (const _ of glob(path, { cwd: each.root })) found = true;
    if (!found) problems.push(`packages/${folder}/AGENTS.md names ${path}: no package has it`);
  }

  // `## Tx`, then its lines, `- \`Tx.send\``, with the file that has its types
  const modules = new Map<string, { root: string; file: string; names: string }>();
  // its own package first: `Wallet` is a module of two of them
  for (const each of [packed, ...all]) {
    const api = await readFile(join(each.root, "docs/api.md"), "utf8");
    for (const section of api.split(/^## /m).slice(1)) {
      const name = /^\w+/.exec(section)?.[0] ?? "";
      const file = /declared in `([^`]+)`/.exec(section)?.[1];
      if (file === undefined || modules.has(name)) continue;
      modules.set(name, { root: each.root, file, names: section });
    }
  }
  for (const text of code) {
    for (const [, module = "", name = ""] of text.matchAll(/(?<![\w.@/])([A-Z]\w+)\.(\w+)/g)) {
      const found = modules.get(module);
      if (found === undefined || found.names.includes(`\`${module}.${name}\``)) continue;
      const types = await readFile(join(found.root, found.file), "utf8");
      const isType = new RegExp(`\\b(type|interface|class) ${name}\\b|\\b${name}[,: ]`).test(types);
      if (!isType)
        problems.push(`packages/${folder}/AGENTS.md names ${module}.${name}: there is none`);
    }
  }
};

const folders = Object.keys(LIMITS) as ReadonlyArray<keyof typeof LIMITS>;
const packages = await Promise.all(folders.map(pack));

for (const packed of packages) {
  const { folder, root, files, bytes } = packed;
  const missing = missingFrom([...files]);
  if (missing.length > 0) {
    problems.push(`the tarball of packages/${folder} misses ${missing.join(", ")}`);
    continue;
  }
  const agents = await readFile(join(root, "AGENTS.md"));
  if (!agents.equals(await readFile(join(root, "CLAUDE.md")))) {
    problems.push(`packages/${folder}: copy AGENTS.md to CLAUDE.md, they have to be the same`);
  }
  const limit = LIMITS[folder];
  if (agents.length > limit.agents) {
    problems.push(`packages/${folder}/AGENTS.md has ${agents.length} bytes, over ${limit.agents}`);
  }
  if (bytes > limit.tarball) {
    problems.push(`the tarball of packages/${folder} has ${bytes} bytes, over ${limit.tarball}`);
  }
  const links = await checkLinks(packed);
  await checkNames(packed, packages);
  const pages = [...files].filter((file) => file.startsWith("docs/")).length;
  console.log(
    `packages/${folder}: ${bytes} bytes, AGENTS.md ${agents.length}, ${pages} pages, ${links} links`,
  );
}

if (problems.length > 0) {
  console.error(`\nwhat the packages ship has ${problems.length} problem(s):`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
