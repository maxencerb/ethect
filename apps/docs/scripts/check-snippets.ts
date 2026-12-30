/**
 * Snippet typecheck gate for the docs site.
 *
 * Extracts every ```ts / ```typescript / ```tsx fence from src/content/docs, and from the
 * `AGENTS.md` of each published package, into .snippets/, one
 * directory per page and one module per fence (an `export {}` is appended so identifiers never
 * collide across snippets), and runs `tsc --noEmit` over the lot, with `@ethect/core`,
 * `@ethect/walletconnect`, `effect`, `@effect/platform-node`, `@effect/vitest`, `viem` (for the pages that compare the two
 * libraries) and `react` (for the components of the browser guides) resolvable.
 *
 * Conventions enforced on doc authors:
 * - every ts or tsx fence must typecheck STANDALONE (own imports included): that keeps examples
 *   copy-pasteable. The options are those of a strict project, `noUncheckedIndexedAccess`
 *   included: an example that reads `receipts[1].blockNumber` does not pass here either;
 * - a tsx fence is a `.tsx` module: its JSX is compiled against `@types/react`, with the
 *   automatic runtime, so a component needs no `import React`. Nothing is rendered;
 * - a fence titled with a file name (`title="transport.ts"`, `title="ethect.tsx"`) is written
 *   under that name, so the other fences of the SAME page can import it
 *   (`import { Http } from "./transport"`): that is how a tabbed `program.ts` / `transport.ts`
 *   example typechecks, and how a component uses the hooks of the page. The title has the
 *   extension of its fence: JSX in a file named `.ts` does not compile. When a title repeats
 *   on a page, the first fence owns the name;
 * - a fence can use a titled file that ANOTHER page shows, by naming it in its meta:
 *   `uses="guides/wallet-selection/ethect.tsx"` is the fence titled `ethect.tsx` of the page
 *   `guides/wallet-selection`, copied next to the fences of this page so that
 *   `import { run } from "./ethect"` resolves. That is how a file is shown once and used by the
 *   guides that follow. The files it imports from its own page come with it, but for those that
 *   this page shows itself. A page cannot borrow a file it also defines;
 * - a fence that imports something this app cannot resolve opts out with a `nocheck` word in
 *   the fence meta: ```ts nocheck. It is never used to hide a type error: to show code that
 *   must not compile, mark the line with `// @ts-expect-error`, which the gate then enforces.
 *
 * The README files, of the repository and of each package, are checked too. A README is one program
 * told in parts: its fences are one module, in their order, and the imports it leaves out are in
 * `README_LEFT_OUT` below. An error is at the line it has in the README.
 *
 * Line ranges in a fence's meta (`collapse={1-8}`, the `{12}` / `{3-5}` line markers) must fall
 * inside the fence: a range past the last line is reported here instead of rendering silently
 * wrong.
 *
 * Arguments narrow the run to the pages whose path contains one of them
 * (`bun run check:snippets reference/eth guides/errors`): a partial run writes to its own
 * scratch directory, so several can run side by side. No argument checks everything.
 *
 * Requires the packages to be built first (`vp run -r build` at the repo root): each resolves
 * through its dist/ types. The compiler is TypeScript 7, the one the library itself is
 * checked with. Run via `bun run check:snippets` or `vp run @ethect/docs#check:snippets` (plain
 * Node, no Vite+ needed).
 */

import { spawnSync } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { transfers } from "../src/components/landing/content.ts";
import { runs } from "../src/components/landing/examples.ts";

const docsRoot = fileURLToPath(new URL("..", import.meta.url));
const contentDir = join(docsRoot, "src/content/docs");
const repoRoot = join(docsRoot, "../..");
const filters = process.argv.slice(2);
// The full gate owns `.snippets/` itself; a filtered run gets a private subdirectory, removed
// again when it passes.
const scratchRoot = join(docsRoot, ".snippets");
const scratchDir = filters.length > 0 ? join(scratchRoot, `partial-${process.pid}`) : scratchRoot;

interface Snippet {
  page: string;
  line: number;
  code: string;
  meta: string;
  checked: boolean;
  /** The extension of the module the fence is written as: `tsx` for a fence with JSX. */
  extension: "ts" | "tsx";
}

async function collectPages(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await collectPages(full)));
    else if (/\.mdx?$/.test(entry.name)) out.push(full);
  }
  return out.sort();
}

function extractSnippets(page: string, source: string): Snippet[] {
  const snippets: Snippet[] = [];
  const lines = source.split("\n");
  let i = 0;
  while (i < lines.length) {
    // `tsx` before `ts`: the longer name first, so that `\b` is not what tells them apart
    const open = /^(\s*)```(tsx|typescript|ts)\b(.*)$/.exec(lines[i] ?? "");
    if (open === null) {
      i += 1;
      continue;
    }
    const [, indent = "", language, meta = ""] = open;
    const fenceLine = i + 1; // 1-based line of the opening fence
    const body: string[] = [];
    i += 1;
    while (i < lines.length && (lines[i] ?? "").trim() !== "```") {
      const line = lines[i] ?? "";
      body.push(line.startsWith(indent) ? line.slice(indent.length) : line);
      i += 1;
    }
    i += 1; // skip the closing fence
    snippets.push({
      page,
      line: fenceLine,
      code: body.join("\n"),
      meta,
      checked: !/\bnocheck\b/.test(meta),
      extension: language === "tsx" ? "tsx" : "ts",
    });
  }
  return snippets;
}

/** The files of other pages a fence names in its meta: `uses="guides/wallet-selection/ethect.tsx"`. */
function usedFiles(meta: string): string[] {
  return [...meta.matchAll(/\buses=(["'])([^"']+)\1/g)].flatMap((use) =>
    (use[2] ?? "").split(",").map((file) => file.trim()),
  );
}

/** The fence of the page `<page>/<title>` names, read from that page. An error says what is missing. */
async function fenceOf(file: string): Promise<Snippet | string> {
  const [, slug, title] = /^(.+)\/([\w.-]+\.tsx?)$/.exec(file) ?? [];
  if (slug === undefined) return `that is not <page>/<file>.ts or <page>/<file>.tsx`;
  for (const candidate of [`${slug}.mdx`, `${slug}.md`, `${slug}/index.mdx`, `${slug}/index.md`]) {
    const page = join(contentDir, candidate);
    const source = await readFile(page, "utf8").catch(() => undefined);
    if (source === undefined) continue;
    const fence = extractSnippets(page, source).find(
      (snippet) => snippet.checked && titleOf(snippet.meta) === title,
    );
    return fence ?? `the page ${candidate} has no checked fence titled "${title}"`;
  }
  return `there is no page ${slug}`;
}

/** The titled fences of its own page that a fence imports, and those that they import. */
async function importedBy(
  fence: Snippet,
  found = new Map<string, Snippet>(),
): Promise<Map<string, Snippet>> {
  const siblings = extractSnippets(fence.page, await readFile(fence.page, "utf8"));
  for (const [, name] of fence.code.matchAll(/ from "\.\/([\w.-]+)"/g)) {
    const sibling = siblings.find(({ checked, meta }) => {
      const title = titleOf(meta);
      return checked && title !== undefined && title.replace(/\.tsx?$/, "") === name;
    });
    const title = sibling && titleOf(sibling.meta);
    if (sibling === undefined || title === undefined || found.has(title)) continue;
    await importedBy(sibling, found.set(title, sibling));
  }
  return found;
}

/** The file name a fence is titled with, when it names a .ts or .tsx file. */
function titleOf(meta: string): string | undefined {
  return /\btitle=(["'])([\w./-]+\.tsx?)\1/.exec(meta)?.[2];
}

/** Every line number named by a `{…}` group of the fence meta (`collapse={1-8}`, `{12}`, `{3-5, 9}`). */
function metaLines(meta: string): number[] {
  const lines: number[] = [];
  for (const group of meta.matchAll(/\{([\d\s,-]+)\}/g)) {
    for (const n of (group[1] ?? "").matchAll(/\d+/g)) lines.push(Number(n[0]));
  }
  return lines;
}

/** What a README uses and does not import: said once here, so that its examples stay short. */
const README_LEFT_OUT: Readonly<Record<string, ReadonlyArray<string>>> = {
  "README.md": [
    `import { NodeServices } from "@effect/platform-node";`,
    `import { assert, layer } from "@effect/vitest";`,
    `import { Config, ManagedRuntime, Semaphore, Stream } from "effect";`,
    `import { Otlp } from "effect/observability";`,
    `import { Connection, Delegation, Transport, Wallets } from "@ethect/core";`,
    `import { Eth } from "@ethect/core/rpc";`,
    `declare const window: { readonly ethereum: import("@ethect/core").Eip1193.Provider };`,
    `declare const render: (wallets: ReadonlyArray<Wallets.Wallet>) => void;`,
  ],
};

/** The READMEs, each as one module whose lines are those of the README. */
async function readmes(): Promise<Array<{ readme: string; file: string; code: string }>> {
  const packages = await readdir(join(repoRoot, "packages"));
  const out: Array<{ readme: string; file: string; code: string }> = [];
  for (const readme of ["README.md", ...packages.map((name) => `packages/${name}/README.md`)]) {
    const source = await readFile(join(repoRoot, readme), "utf8").catch(() => undefined);
    if (source === undefined) continue;
    const lines: string[] = [];
    const fences = extractSnippets(readme, source).filter((fence) => fence.checked);
    for (const { line, code } of fences) {
      while (lines.length < line) lines.push("");
      lines.push(...code.split("\n"));
    }
    if (fences.length === 0) continue;
    lines[0] = (README_LEFT_OUT[readme] ?? []).join(" ");
    out.push({
      readme,
      file: `${readme.replace(/\.md$/, "").replaceAll("/", "__")}.ts`,
      code: lines.join("\n"),
    });
  }
  return out;
}

/** The `AGENTS.md` of each published package: read as a page, so each of its fences stands alone. */
const agents = ["core", "ui", "walletconnect"].map((name) =>
  join(repoRoot, "packages", name, "AGENTS.md"),
);

/** `guides/errors.mdx` for a page of the site, `packages/core/AGENTS.md` for a file of a package. */
const nameOf = (page: string) =>
  relative(page.startsWith(contentDir) ? contentDir : repoRoot, page);

const pages = [...(await collectPages(contentDir)), ...agents].filter(
  (page) => filters.length === 0 || filters.some((f) => nameOf(page).includes(f)),
);
if (pages.length === 0) {
  console.error(`no page under src/content/docs matches: ${filters.join(", ")}`);
  process.exit(1);
}

const all: Array<Snippet & { file: string }> = [];
// The files borrowed from other pages, by where they are written. They are copies: the fence
// itself is counted, and reported, on the page that shows it.
const copies = new Map<string, Snippet>();
const rangeErrors: string[] = [];
const useErrors: string[] = [];
for (const page of pages) {
  const source = await readFile(page, "utf8");
  const rel = nameOf(page);
  const dir = rel.replace(/\.mdx?$/, "").replaceAll("/", "__");
  const fences = extractSnippets(page, source);
  if (rel === "index.mdx") {
    const hero = transfers.map(({ file, code, result }) => ({
      file,
      code: `import { Effect } from "effect";
import { type Address, Erc20, Tx } from "@ethect/core";
type Receipt = import("@ethect/core/rpc").Receipt.Receipt;
declare const USDC: Address.Address, to: Address.Address, amount: bigint;
${code}
transfer satisfies Effect.Effect<${result}, unknown, unknown>;`,
    }));
    for (const { file, code } of [...hero, ...runs]) {
      fences.push({ page, line: 1, code, meta: `title="${file}"`, checked: true, extension: "ts" });
    }
  }
  for (const snippet of fences) {
    for (const used of usedFiles(snippet.meta)) {
      const name = used.slice(used.lastIndexOf("/") + 1);
      const fence = fences.some((own) => titleOf(own.meta) === name)
        ? `the page shows a file of that name itself`
        : await fenceOf(used);
      if (typeof fence === "string") {
        useErrors.push(`${rel}:${snippet.line} uses "${used}", but ${fence}`);
        continue;
      }
      copies.set(`${dir}/${name}`, fence);
      for (const [title, imported] of await importedBy(fence)) {
        const isShown = fences.some((own) => titleOf(own.meta) === title);
        if (!isShown) copies.set(`${dir}/${title}`, imported);
      }
    }
  }
  for (const snippet of fences) {
    const length = snippet.code.split("\n").length;
    const past = metaLines(snippet.meta).filter((n) => n < 1 || n > length);
    if (past.length > 0) {
      rangeErrors.push(
        `${rel}:${snippet.line} meta names line ${past.join(", ")} but the fence has ${length} line(s)`,
      );
    }
    if (!snippet.checked) continue;
    // one directory per page; the file is the fence's title when it names a .ts or .tsx file (so
    // sibling fences can import it), else its line: a tsc error then reads as page + file or
    // fence line
    const title = titleOf(snippet.meta);
    const named = title === undefined ? undefined : `${dir}/${title}`;
    const file =
      named !== undefined && !all.some((s) => s.file === named)
        ? named
        : `${dir}/L${snippet.line}.${snippet.extension}`;
    all.push({ ...snippet, file });
  }
}

if (rangeErrors.length > 0) {
  console.error(`fence meta line range(s) out of bounds:\n  ${rangeErrors.join("\n  ")}`);
  process.exit(1);
}
if (useErrors.length > 0) {
  console.error(`fence meta uses a file that cannot be borrowed:\n  ${useErrors.join("\n  ")}`);
  process.exit(1);
}

await rm(scratchDir, { recursive: true, force: true });
await mkdir(scratchDir, { recursive: true });

const written = [...all, ...[...copies].map(([file, snippet]) => ({ ...snippet, file }))];
for (const { file, page, line, code } of written) {
  const header = `// from ${relative(docsRoot, page)}:${line}\n`;
  await mkdir(dirname(join(scratchDir, file)), { recursive: true });
  await writeFile(join(scratchDir, file), `${header}${code}\n\nexport {};\n`);
}

// An example imports the artifact its reader's compiler writes, `../out/Vault.sol/Vault.json`. It is
// not here: this is what the examples read of one.
await writeFile(
  join(scratchDir, "artifacts.d.ts"),
  `declare module "*.json" {
  const artifact: {
    readonly abi: ReadonlyArray<{ readonly type: string }>;
    readonly bytecode: { readonly object: string };
  };
  export default artifact;
}\n`,
);

// What Vite gives a page: the flag of a build for development, and the styles that a script imports.
await writeFile(
  join(scratchDir, "vite.d.ts"),
  `interface ImportMeta { readonly env: { readonly DEV: boolean } }\ndeclare module "*.css";\n`,
);

const programs = filters.length === 0 ? await readmes() : [];
for (const { file, code } of programs) {
  await writeFile(join(scratchDir, file), `${code}\n\nexport {};\n`);
}

const vitest = createRequire(import.meta.resolve("vite-plus/package.json")).resolve(
  "vitest/package.json",
);
await writeFile(
  join(scratchDir, "tsconfig.json"),
  `${JSON.stringify(
    {
      compilerOptions: {
        strict: true,
        // What a strict project has on: `const [a, b] = yield* Tx.send([…])` followed by
        // `b.blockNumber` must not type-check here when it does not there.
        noUncheckedIndexedAccess: true,
        noEmit: true,
        skipLibCheck: true,
        target: "es2022",
        // `dom` for what a browser example touches (`window`, `Response`).
        lib: ["es2023", "dom"],
        module: "esnext",
        moduleResolution: "bundler",
        // `node main.ts` finds `./pay.ts`, and not `./pay`: a page that runs on Node writes the first.
        allowImportingTsExtensions: true,
        // The JSX of a tsx fence, typed by `@types/react`: `react/jsx-runtime` is resolved from
        // this app like any other import.
        jsx: "react-jsx",
        // `process.argv` and `node:fs/promises`, for a program of a page that runs on Node.
        types: ["node"],
        // A reader installs Vitest. Here it is a dependency of Vite+, which only Vite+ can import.
        paths: { vitest: [join(dirname(vitest), "dist/index.d.ts")] },
      },
      include: ["**/*.ts", "**/*.tsx"],
    },
    null,
    2,
  )}\n`,
);

const tsx = all.filter((snippet) => snippet.extension === "tsx").length;
console.log(
  `checking ${all.length} snippet(s), ${tsx} of them tsx, from ${pages.length} page(s), and ${programs.length} README(s)…`,
);

// The workspace's TypeScript 7, run on the current Node (no package-manager executor needed).
// Its `exports` map only opens `package.json`, so the binary is found next to it.
const tscBin = join(
  dirname(fileURLToPath(import.meta.resolve("typescript/package.json"))),
  "bin/tsc",
);
const tsc = spawnSync(
  process.execPath,
  [tscBin, "-p", join(scratchDir, "tsconfig.json"), "--pretty"],
  { cwd: docsRoot, stdio: "inherit" },
);
if (tsc.status !== 0) {
  console.error(
    `\nsnippet typecheck FAILED — files are <page>/L<fence line>.ts (.tsx for a tsx fence) or <page>/<fence title> (kept in ${relative(docsRoot, scratchDir)}/).`,
  );
  process.exit(tsc.status ?? 1);
}
if (filters.length > 0) await rm(scratchDir, { recursive: true, force: true });
console.log("all snippets typecheck.");
