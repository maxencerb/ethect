/**
 * Writes the documentation that a package ships, in its `docs/`: for whoever reads it with no network,
 * a coding agent first. It runs at the end of the `build` of each package, and what it writes is never
 * committed.
 *
 *   node scripts/package-docs.ts core            docs/ of packages/core
 *   node scripts/package-docs.ts walletconnect
 *   node scripts/package-docs.ts ui
 *
 * - `docs/<path of the page on the site>.md`: the pages of {@link PAGES}, by the code that writes the `.md`
 *   pages of the site. A link to a page that is there too is relative. Any other goes to the site.
 * - `docs/README.md`: those pages, each with what it is about, in the order of the sidebar.
 * - `docs/api.md`: every function of the package on a line, with the file that declares it. The
 *   reference of the site is not in the package: it would double what an install downloads, and the
 *   comments of those files say most of it.
 *
 * It needs the `dist` of the package, and nothing else: no dependency of the site.
 */
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parts } from "../sidebar.mjs";
import { SITE_URL } from "../site.mjs";
import { type Links, linksTo, markdownPath, pageToMarkdown } from "../src/lib/page-markdown.ts";

/** The pages each package ships, by the start of their path. */
const PAGES: Readonly<Record<string, ReadonlyArray<string>>> = {
  core: ["getting-started/", "guides/", "concepts/", "rpc/guides/"],
  walletconnect: ["walletconnect"],
  ui: ["ui"],
};

const contentDir = fileURLToPath(new URL("../src/content/docs", import.meta.url));

interface Page {
  /** Its path on the site, `guides/contracts`. */
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly body: string;
}

/** One line of the front matter. A value may be quoted, when it holds a colon. */
const fieldOf = (head: string, name: string, file: string): string => {
  const value = new RegExp(`^${name}: (.+)$`, "m").exec(head)?.[1];
  if (value === undefined) throw new Error(`${file}: no ${name} on one line`);
  return value.startsWith('"') ? String(JSON.parse(value)) : value;
};

/** Every page of the site, by its path. */
const pages = async (): Promise<ReadonlyMap<string, Page>> => {
  const files = (await readdir(contentDir, { recursive: true })).filter((file) =>
    /\.mdx?$/.test(file),
  );
  const found = await Promise.all(
    files.map(async (file): Promise<[string, Page]> => {
      const source = await readFile(join(contentDir, file), "utf8");
      const [whole, head = ""] = /^---\n([\s\S]*?)\n---\n/.exec(source) ?? [];
      if (whole === undefined) throw new Error(`${file}: no front matter`);
      const slug = file.replaceAll("\\", "/").replace(/(^|\/)?(index)?\.mdx?$/, "");
      return [
        slug,
        {
          slug,
          title: fieldOf(head, "title", file),
          description: fieldOf(head, "description", file),
          body: source.slice(whole.length),
        },
      ];
    }),
  );
  return new Map(found);
};

// ── the pages ────────────────────────────────────────────────────────────────

const onSite = linksTo(SITE_URL);

/** The links of the page `from`: relative to a page that is in the package, else to the site. */
const linksFrom =
  (from: string, inPackage: ReadonlySet<string>): Links =>
  (path) => {
    const [, slug = "", fragment = ""] = /^\/([^#?]*?)\/?(#.*)?$/.exec(path) ?? [];
    if (!inPackage.has(slug)) return onSite(path);
    const to = posix.relative(posix.dirname(markdownPath(from)), markdownPath(slug));
    return `${to.startsWith(".") ? to : `./${to}`}${fragment}`;
  };

interface Group {
  readonly label: string;
  readonly slugs: ReadonlyArray<string>;
}

const slugsOf = (item: unknown): ReadonlyArray<string> => {
  if (typeof item !== "object" || item === null) return [];
  if ("slug" in item && typeof item.slug === "string") return [item.slug];
  return "items" in item && Array.isArray(item.items) ? item.items.flatMap(slugsOf) : [];
};

/** The groups of the sidebar, in its order. */
const groups: ReadonlyArray<Group> = parts.flatMap((part) =>
  part.groups.map((group) => ({
    label: typeof group === "object" && "label" in group ? String(group.label) : "",
    slugs: slugsOf(group),
  })),
);

const indexOf = (name: string, all: ReadonlyMap<string, Page>, inPackage: ReadonlySet<string>) => {
  const sections = groups.flatMap(({ label, slugs }) => {
    const lines = slugs
      .filter((slug) => inPackage.has(slug))
      .map((slug) => {
        const { title, description } = all.get(slug)!;
        return `- [${title}](.${markdownPath(slug)}): ${description}`;
      });
    return lines.length === 0 ? [] : [`## ${label}\n\n${lines.join("\n")}`];
  });
  return `${[
    `# The documentation of ${name}`,
    `The pages of ${SITE_URL}, as they were for this version. Every function, with the file that declares it, is in [api.md](./api.md).`,
    ...sections,
  ].join("\n\n")}\n`;
};

// ── the functions ────────────────────────────────────────────────────────────

/** What a module exports under a name: a value and where it is declared, or a whole module. */
interface Export {
  readonly name: string;
  readonly file: string;
  readonly says: string;
  /** `file` is a module, gathered under this name: `export * as Eth from "./Eth.mjs"`. */
  readonly isModule: boolean;
}

/** The first sentence of the comment that ends where `at` is. */
const sentenceBefore = (source: string, at: number): string => {
  const end = source.lastIndexOf("*/", at);
  if (end === -1 || source.slice(end + 2, at).trim() !== "") return "";
  const comment = source.slice(source.lastIndexOf("/**", end) + 3, end);
  const text = comment
    .replace(/^\s*\* ?/gm, "")
    .replace(/\{@link (?:[^}|]*\|)?\s*([^}]*)\}/g, "`$1`")
    .split(/\n\s*\n|\n@|```/)[0]!
    .replace(/\s+/g, " ")
    .trim();
  return /^.+?\.(?=\s|$)/.exec(text)?.[0] ?? text.replace(/:$/, ".");
};

/**
 * The names in the braces of an import or an export: what each is there, and what it is here. Not a type,
 * and not a name in quotes, which is how a function that shares its name is exported.
 */
const namesIn = (list: string) =>
  [...list.matchAll(/("[^"]*"|[\w$]+)(?:\s+as\s+("[^"]*"|[\w$]+))?(?=\s*(?:,|$))/g)]
    .map(([whole, from = "", to = from]) => ({ whole, from, to }))
    .filter(({ whole }) => !whole.includes('"'));

/**
 * The values that a declaration file exports, in each of the ways the build writes one. Its types are
 * found beside them, in the same file.
 */
const exportsOf = async (file: string): Promise<ReadonlyArray<Export>> => {
  const source = await readFile(file, "utf8");
  const fileOf = (path: string) => join(dirname(file), path.replace(/\.mjs$/, ".d.mts"));
  const declared = (name: string): Export | undefined => {
    const at = new RegExp(
      `^(?:export )?declare (?:const|function|class|let) ${name.replaceAll("$", "\\$")}\\b`,
      "m",
    ).exec(source);
    if (at === null) return undefined;
    // what `Effect.catchTag` takes: the class is `Signer.Rejected`, and its tag `SignerRejected`
    const type = new RegExp(
      `^(?:declare const ${name}_base: [^;]*;|export interface ${name}\\b)[^;]*?readonly _tag: "(\\w+)"`,
      "m",
    );
    const tag = type.exec(source)?.[1];
    const said = sentenceBefore(source, at.index);
    const says = tag === undefined ? said : `${said} Its tag is \`${tag}\`.`.trim();
    return { name, file, says, isModule: false };
  };
  const moduleAt = async (path: string, name: string): Promise<Export> => ({
    name,
    file: fileOf(path),
    says: await summaryOf(fileOf(path)),
    isModule: true,
  });
  const from = async (path: string, name: string, as: string): Promise<ReadonlyArray<Export>> =>
    path.startsWith(".")
      ? (await exportsOf(fileOf(path)))
          .filter((each) => each.name === name)
          .map((each) => ({ ...each, name: as }))
      : [];

  const imported = new Map<string, { path: string; name: string }>();
  const values = (list: string) => namesIn(list.replace(/\btype [^,]+/g, ""));
  for (const [, list, path] of source.matchAll(/^import (?:type )?\{([^}]*)\} from "([^"]+)";/gm))
    for (const { from: name, to } of values(list!)) imported.set(to, { path: path!, name });
  const modules = new Map<string, string>();
  for (const [, name, path] of source.matchAll(/^import \* as ([\w$]+) from "(\.[^"]+)";/gm))
    modules.set(name!, path!);

  const found: Array<Export> = [];
  for (const [, name] of source.matchAll(/^export declare (?:const|function|class|let) ([\w$]+)/gm))
    if (!found.some((each) => each.name === name)) found.push(declared(name!)!);
  for (const [, name, path] of source.matchAll(/^export \*(?: as (\w+))? from "(\.[^"]+)";/gm))
    found.push(
      ...(name === undefined ? await exportsOf(fileOf(path!)) : [await moduleAt(path!, name)]),
    );
  for (const [, list, path] of source.matchAll(/^export \{([^}]*)\}(?: from "([^"]+)")?;/gm)) {
    for (const { from: name, to } of values(list!)) {
      const own = path === undefined ? declared(name) : undefined;
      const other = path === undefined ? imported.get(name) : { path, name };
      const module = path === undefined ? modules.get(name) : undefined;
      if (own !== undefined) found.push({ ...own, name: to });
      else if (module !== undefined) found.push(await moduleAt(module, to));
      else if (other !== undefined) found.push(...(await from(other.path, other.name, to)));
    }
  }
  return found;
};

/** What a module says of itself, at its top. */
const summaryOf = async (file: string): Promise<string> => {
  const source = await readFile(file, "utf8");
  return source.startsWith("/**") ? sentenceBefore(source, source.indexOf("*/") + 2) : "";
};

/** Each of these, and what is in the modules among them: `Signer.Estimate.Reverted`. */
const flat = async (all: ReadonlyArray<Export>, prefix: string): Promise<ReadonlyArray<Export>> =>
  (
    await Promise.all(
      all.map(async (each) => {
        const named = { ...each, name: `${prefix}${each.name}` };
        return each.isModule ? flat(await exportsOf(each.file), `${named.name}.`) : [named];
      }),
    )
  ).flat();

/**
 * The names of the values that a built module has when a program imports it. The ones in quotes are
 * left out, as in {@link namesIn}.
 */
const namesAtRunTime = (module: object, prefix = ""): ReadonlyArray<string> =>
  Object.entries(module)
    .filter(([name]) => /^[\w$]+$/.test(name))
    .flatMap(([name, value]) =>
      Object.prototype.toString.call(value) === "[object Module]"
        ? namesAtRunTime(value, `${prefix}${name}.`)
        : [`${prefix}${name}`],
    );

/**
 * The entry points of a package, with what each one exports. It fails when an entry has a value that
 * gets no line, or a line for what is no value of it: the build may write an export in a way that
 * {@link exportsOf} does not know.
 */
const apiOf = async (root: string, name: string): Promise<string> => {
  const manifest: { exports: Record<string, string | { types: string }> } = JSON.parse(
    await readFile(join(root, "package.json"), "utf8"),
  );
  const entries = Object.entries(manifest.exports).flatMap(([path, target]) =>
    typeof target === "string" && target.endsWith(".mjs")
      ? [
          {
            from: posix.join(name, path),
            target,
            file: join(root, target.replace(/\.mjs$/, ".d.mts")),
          },
        ]
      : [],
  );
  const problems: Array<string> = [];
  const sections: Array<string> = [];
  const written = new Set<string>();
  const named = new Set<string>();
  /** By the file of a contract, the names that are written as its own: `balanceOf`, of `Erc20`. */
  const onContract = new Map<string, ReadonlySet<string>>();

  const section = (title: string, first: string, lines: ReadonlyArray<Export>, file?: string) => {
    const list = lines.map((each) => {
      named.add(each.name);
      const at = each.file === file ? "" : ` (${posix.relative(root, each.file)})`;
      return `- \`${each.name}\`${at}${each.says === "" ? "" : `: ${each.says}`}`;
    });
    sections.push([`## ${title}`, first.trim(), list.join("\n")].filter(Boolean).join("\n\n"));
  };

  for (const { from, target, file: entry } of entries) {
    const all = await exportsOf(entry);
    const module: Record<string, object> = await import(pathToFileURL(join(root, target)).href);
    const read = new Set((await flat(all, "")).map((each) => each.name));
    const real = new Set(namesAtRunTime(module));
    const extra = [...read].filter((each) => !real.has(each));
    if (extra.length > 0) problems.push(`${from}: in its types alone: ${extra.join(", ")}`);
    if (written.has(entry)) continue;

    const { gathered = [], alone = [] } = Object.groupBy(all, (each) =>
      each.isModule || entries.some(({ file }) => file === each.file && file !== entry)
        ? "gathered"
        : "alone",
    );
    for (const each of gathered) {
      const { name: title, file, isModule } = each;
      const first = `\`import { ${title} } from "${from}"\`, declared in \`${posix.relative(root, file)}\`. ${await summaryOf(file)}`;
      const inside = await exportsOf(file);
      if (isModule) {
        written.add(file);
        section(title, first, await flat(inside, `${title}.`), file);
        continue;
      }
      // a contract, as `Erc20`: what its file exports beside it is on it too, but for its errors
      const on = inside.filter((one) => one.name !== title && one.name in module[title]!);
      onContract.set(file, new Set([title, ...on.map((one) => one.name)]));
      section(title, first, [each, ...(await flat(on, `${title}.`))], file);
    }

    const left = alone.filter((each) => !onContract.get(entry)?.has(each.name));
    if (left.length > 0 || all.length === 0) {
      const summary = await summaryOf(entry);
      if (left.length === 0 && summary === "") problems.push(`${from}: nothing to say of it`);
      const names = left.map((each) => each.name);
      const few = names.length > 2 ? `${names.slice(0, 2).join(", ")}, …` : names.join(", ");
      const imports = names.length === 0 ? `import "${from}"` : `import { ${few} } from "${from}"`;
      section(from, `\`${imports}\`. ${summary}`, left);
    }
    const missing = [...real].filter(
      (each) => !named.has(each) && !onContract.get(entry)?.has(each),
    );
    if (missing.length > 0) problems.push(`${from}: no line for ${missing.join(", ")}`);
  }
  if (problems.length > 0) throw new Error(`docs/api.md would be wrong:\n${problems.join("\n")}`);
  return `${[
    `# The functions of ${name}`,
    `One line each, with the file that declares it when it is not the one of its module. It is long: search a name here, then read that file: its comments are the reference, with the options and the failures. With no network, that is all of it. The site has a page for each at ${SITE_URL}/llms.txt.`,
    ...sections,
  ].join("\n\n")}\n`;
};

// ── what is written ──────────────────────────────────────────────────────────

const [folder = ""] = process.argv.slice(2);
const starts = PAGES[folder];
if (starts === undefined) {
  console.error(`which package? ${Object.keys(PAGES).join(", ")}`);
  process.exit(1);
}
const root = fileURLToPath(new URL(`../../../packages/${folder}`, import.meta.url));
if (!existsSync(join(root, "dist/index.d.mts"))) {
  console.error(`packages/${folder}/dist is not built: \`vp run build\` there does both.`);
  process.exit(1);
}
const { name }: { name: string } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));

const all = await pages();
const inPackage = new Set(
  groups
    .flatMap(({ slugs }) => slugs)
    .filter((slug) => starts.some((start) => slug === start || slug.startsWith(start))),
);
const files = new Map<string, string>([
  ["README.md", indexOf(name, all, inPackage)],
  ["api.md", await apiOf(root, name)],
]);
for (const slug of inPackage) {
  const { title, description, body } = all.get(slug)!;
  const page = { id: slug, title, description, body };
  files.set(markdownPath(slug).slice(1), pageToMarkdown(page, linksFrom(slug, inPackage)));
}

const docs = join(root, "docs");
await rm(docs, { recursive: true, force: true });
for (const [file, text] of files) {
  await mkdir(dirname(join(docs, file)), { recursive: true });
  await writeFile(join(docs, file), text);
}
const kilobytes = [...files.values()].reduce((sum, text) => sum + Buffer.byteLength(text), 0) / 1e3;
console.log(`packages/${folder}/docs: ${files.size} files, ${Math.round(kilobytes)} kB`);
