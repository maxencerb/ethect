/**
 * Coverage gate for the docs site: every module the entry points of `@ethect/core` export,
 * every export of each module and every JSON-RPC method must be documented on a page that the
 * sidebar reaches, in the part of the site that belongs to its entry point.
 *
 * What is public is read from the built package, not listed by hand:
 * - the entry points are the paths of its `exports` map built at the root of `dist` (`.`,
 *   `./chains`, `./ens`, `./rpc`, `./testing`). Any other path is that of one module (`./Abi`,
 *   `./rpc/Log`): TypeScript names the types of the module through it in a declaration it emits;
 * - the modules of an entry are the namespaces its declaration file exports (`Eth`, `Block`, …);
 * - a contract an entry exports (`Erc20`: a function with its definitions on it, and a path of
 *   its own whose module exports each definition alone) is checked as a module: every definition
 *   on it is one of its exports;
 * - `@ethect/core/chains` gathers no module: what it exports are values, one per chain;
 * - the exports of a module are what the type checker finds in it, types included;
 * - a method is an export that carries a `method` wire name, a subscription one with a `kind`.
 *
 * The rules:
 * - a module is documented where its entry point is: `@ethect/core` under `reference/`,
 *   `@ethect/core/ens` under `reference/ens/`, `@ethect/core/rpc` under `rpc/`,
 *   `@ethect/core/testing` under `reference/testing/`, `@ethect/core/chains` under
 *   `reference/chains/`;
 * - a method `Eth.getBalance` needs a sidebar page titled `Eth.getBalance`, or a page under
 *   `rpc/eth` with a heading `getBalance`; that page must name the wire method
 *   (`eth_getBalance`) in a code span or a fence;
 * - a method a namespace re-exports from another (`Wallet.chainId` is `Eth.chainId`) is
 *   documented where it is defined, and the overview of the namespace that re-exports it must
 *   name it;
 * - a subscription kind `Eth.subscribe.newHeads` needs a page with that title;
 * - every param of a method or subscription kind has a name, never `args_0`, and a page titled
 *   with the method documents those names, in order, as the `###` headings of its
 *   `## Parameters` section: `### address`, `### block (optional)`;
 * - a page is titled with the name of a module when its title is that name, or ends with it
 *   between parentheses after what the module is in plain words: `Ev`, or `Events (Ev)`. The
 *   overview of a module has the second form, so that a tab or a search result says what it is;
 * - any other module (`Block`, `Address`, `RpcError`, …) needs a sidebar page titled with its
 *   name, and every export of the module must be named on that page or, when the page is the
 *   overview of a folder, on a page of that folder. Named means written as `Block.Header`, as
 *   the code span `Header`, or as a heading: a word in a sentence does not count. Two entry
 *   points may each export a module of one name (`Block`): each has its page, under its own
 *   part of the site;
 * - a type an entry point exports on its own (`_`) is named, as a code span, on a page of that
 *   entry point;
 * - a value an entry point exports on its own (`mainnet`, of `@ethect/core/chains`) is named
 *   the same way. Only the entry points of {@link ENTRIES_OF_VALUES} may export one: anywhere
 *   else a value belongs to a module;
 * - every module has a path of its own: the one of its entry point followed by its name, and it
 *   opens the file of the module. It has no place of its own on the site: the pages of the
 *   module cover it. A path that opens anything else fails, a file under `internal` first of all;
 * - no page names an import path the package does not export (`@ethect/core/Eth`);
 * - every page under src/content/docs is in the sidebar, and none is a placeholder.
 *
 * Requires `@ethect/core` to be built first (`vp run -r build` at the repo root). Run via
 * `bun run check:coverage` or `vp run @ethect/docs#check:coverage`.
 */

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import { sidebar } from "../sidebar.mjs";
import { runs } from "../src/components/landing/examples.ts";
import { destinations, type Demo } from "../src/components/motion/demo.ts";
import { traces } from "../src/components/motion/trace.ts";

const docsRoot = fileURLToPath(new URL("..", import.meta.url));
const contentDir = join(docsRoot, "src/content/docs");
const coreRoot = dirname(fileURLToPath(import.meta.resolve("@ethect/core/package.json")));
const PACKAGE = "@ethect/core";

/** Where the modules of each entry point are documented: the slug prefix of their pages. */
const HOME_OF_ENTRY: Record<string, string> = {
  ".": "reference/",
  "./chains": "reference/chains/",
  "./ens": "reference/ens/",
  "./rpc": "rpc/",
  "./testing": "reference/testing/",
};

/** The entry points that export values on their own, and no module: one constant per chain. */
const ENTRIES_OF_VALUES = new Set(["./chains"]);

// --- the documentation -----------------------------------------------------

interface Page {
  slug: string;
  /** What the title names: the title itself, or what it ends with between parentheses. */
  title: string;
  headings: Set<string>;
  text: string;
}

const slugsOf = (item: unknown): string[] => {
  if (typeof item !== "object" || item === null) return [];
  if ("slug" in item && typeof item.slug === "string") return [item.slug];
  if ("items" in item && Array.isArray(item.items)) return item.items.flatMap(slugsOf);
  return [];
};

const fileOf = (slug: string): string | undefined =>
  [`${slug}.mdx`, `${slug}/index.mdx`, `${slug}.md`, `${slug}/index.md`]
    .map((candidate) => join(contentDir, candidate))
    .find(existsSync);

async function readPage(slug: string, file: string): Promise<Page> {
  const source = await readFile(file, "utf8");
  const title =
    /^title:\s*(.+)$/m
      .exec(source)?.[1]
      ?.trim()
      .replace(/^(["'])(.*)\1$/, "$2")
      // `Events (Ev)` is the page of `Ev`
      .replace(/^.+ \(([\w.]+)\)$/, "$1") ?? "";
  const headings = new Set<string>();
  let inFence = false;
  for (const line of source.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const heading = inFence ? null : /^#{2,4}\s+(.+?)\s*$/.exec(line);
    if (heading) headings.add((heading[1] ?? "").replaceAll("`", ""));
  }
  return { slug, title, headings, text: source };
}

async function contentFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await contentFiles(full)));
    else if (/\.mdx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

const failures: string[] = [];
const fail = (message: string) => void failures.push(message);

const pages: Page[] = [];
const inSidebar = new Set<string>();
for (const slug of sidebar.flatMap(slugsOf)) {
  const file = fileOf(slug);
  if (file === undefined) {
    fail(`sidebar slug "${slug}" has no page`);
    continue;
  }
  inSidebar.add(file);
  pages.push(await readPage(slug, file));
}

const byTitle = (title: string) => pages.find((page) => page.title === title);
/** Whether a page is in a part of the site: the overview of `reference/ens/` is `reference/ens`. */
const under = (page: Page, home: string) => `${page.slug}/`.startsWith(home);
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whether `name` is written in the text as a word of its own. */
const names = (text: string, name: string) =>
  new RegExp(`(?<![\\w$])${escape(name)}(?![\\w$])`).test(text);

/**
 * Whether a page documents the export `name` of `module`: as `Module.name`, as a code span of
 * its own, or as a heading. The word alone in prose is not enough ("Traces every transaction").
 */
const documents = (page: Page, module: string, name: string) =>
  names(page.text, `${module}.${name}`) ||
  page.text.includes(`\`${name}\``) ||
  page.headings.has(name);

/**
 * The pages that document a module: the one titled with its name and, for an overview, its
 * folder. Where two pages have that title, it is the one under `home`, where its entry point
 * is documented.
 */
function pagesOfModule(name: string, homeOfEntry: string): Page[] {
  const home =
    pages.find((page) => page.title === name && under(page, homeOfEntry)) ?? byTitle(name);
  if (home === undefined) return [];
  const isOverview = fileOf(home.slug)?.endsWith("index.mdx") === true;
  return isOverview
    ? pages.filter((page) => page.slug === home.slug || page.slug.startsWith(`${home.slug}/`))
    : [home];
}

// --- the library -----------------------------------------------------------

interface Entry {
  /** The subpath of the `exports` map: `.`, `./rpc`, `./testing`. */
  subpath: string;
  /** What a program imports it by: `@ethect/core`, `@ethect/core/rpc`. */
  specifier: string;
  declarations: string;
}

const manifest = JSON.parse(await readFile(join(coreRoot, "package.json"), "utf8")) as {
  exports: Record<string, string>;
};
const opened = Object.entries(manifest.exports).filter(([subpath]) => subpath !== "./package.json");
/** An entry point gathers modules, and is built at the root of `dist`: `./dist/rpc.mjs`. */
const isEntry = (file: string) => /^\.\/dist\/[^/]+$/.test(file);
/** The other paths, each with the file it opens: `./Abi` opens `./dist/abi/Abi.mjs`. */
const modulePaths = new Map(opened.filter(([, file]) => !isEntry(file)));
const specifierOf = (subpath: string) =>
  subpath === "." ? PACKAGE : `${PACKAGE}/${subpath.slice(2)}`;
const entries: Entry[] = opened
  .filter(([, file]) => isEntry(file))
  .map(([subpath, file]) => ({
    subpath,
    specifier: specifierOf(subpath),
    declarations: join(coreRoot, file.replace(/\.mjs$/, ".d.mts")),
  }));
for (const { subpath } of entries) {
  if (HOME_OF_ENTRY[subpath] === undefined) {
    fail(`the entry point "${subpath}" has no place on the site: add it to HOME_OF_ENTRY`);
  }
}

// The exports of every module, types included, as the type checker resolves them: through
// `export *`, renames and re-exported namespaces alike.
const program = ts.createProgram(
  entries.map((entry) => entry.declarations),
  {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  },
);
const checker = program.getTypeChecker();

/** The symbol of each export of each module, under `Module.export`. */
const symbols = new Map<string, ts.Symbol>();
const resolved = (symbol: ts.Symbol) =>
  symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;

/** The types an entry point exports on its own, by entry point: `_` is the only one. */
const typesOfEntry = new Map<string, string[]>();

/** The values an entry point exports on its own, by entry point: the chains of `./chains`. */
const valuesOfEntry = new Map<string, string[]>();

/** The path each module has, with the file it is built to. */
const pathOfModule = new Map<string, { name: string; file: string }>();

/** The contracts an entry point exports, `Erc20`, by `Module.name`: checked as modules are. */
let contractCount = 0;

/**
 * A contract an entry point exports, `Erc20`: a function with its definitions on it, which has
 * a path of its own (`./Erc20`) whose module exports the contract and each of its definitions
 * alone. It is documented as a module is: every definition on it is an export to name. Gives
 * the names of its definitions, or `undefined` for a value that is no contract.
 *
 * What makes it one is checked, not assumed: the value is a function at run time, its type has
 * a call signature, it holds definitions, and its module exports each of them alone and nothing
 * else beside the contract. A value that fails any of these is reported, never skipped.
 */
function contractOf(entry: Entry, name: string, target: ts.Symbol): string[] | undefined {
  if (target.flags & ts.SymbolFlags.Module || target.flags & ts.SymbolFlags.TypeAlias) {
    return undefined;
  }
  const value = runtime.get(entry.subpath)?.[name] as unknown;
  if (typeof value !== "function") return undefined;
  const subpath = `${entry.subpath === "." ? "." : entry.subpath}/${name}`;
  const file = modulePaths.get(subpath);
  if (file === undefined) return undefined;
  const type = checker.getTypeOfSymbol(target);
  if (type.getCallSignatures().length === 0) return undefined;
  contractCount++;
  const definitions = checker
    .getPropertiesOfType(type)
    .map((property) => property.name)
    .filter((key) => Object.hasOwn(value, key));
  if (definitions.length === 0) fail(`${name}: a contract with no definition on it`);
  const source = program.getSourceFile(join(coreRoot, file.replace(/\.mjs$/, ".d.mts")));
  const own = source && checker.getSymbolAtLocation(source);
  const alone = own === undefined ? [] : checker.getExportsOfModule(own);
  for (const symbol of alone) symbols.set(`${name}.${symbol.name}`, symbol);
  const exportedAlone = new Set(alone.map((symbol) => symbol.name));
  if (!exportedAlone.has(name)) fail(`${subpath}: does not export the contract ${name}`);
  for (const definition of definitions) {
    if (!exportedAlone.has(definition)) {
      fail(`${name}.${definition}: on the contract, and not exported alone by ${subpath}`);
    }
  }
  for (const other of exportedAlone) {
    // A standard built on another re-exports it whole: `Erc4626` brings `Erc20`, which is
    // documented as a contract of its own.
    const another =
      typeof runtime.get(entry.subpath)?.[other] === "function" &&
      modulePaths.has(`${entry.subpath === "." ? "." : entry.subpath}/${other}`);
    if (other !== name && !definitions.includes(other) && !another) {
      fail(`${subpath}: exports "${other}", which is not a definition of ${name}`);
    }
  }
  pathOfModule.set(subpath, {
    name,
    file: `./${relative(coreRoot, target.declarations?.[0]?.getSourceFile().fileName ?? "").replace(/\.d\.mts$/, ".mjs")}`,
  });
  return definitions;
}

/** The modules an entry point exports, each with the names it exports. */
function modulesOf(entry: Entry): Map<string, string[]> {
  const source = program.getSourceFile(entry.declarations);
  const symbol = source && checker.getSymbolAtLocation(source);
  if (symbol === undefined) throw new Error(`no exports found in ${entry.declarations}`);
  const modules = new Map<string, string[]>();
  for (const exported of checker.getExportsOfModule(symbol)) {
    const target = resolved(exported);
    if (target.flags & ts.SymbolFlags.TypeAlias) {
      typesOfEntry.set(entry.subpath, [...(typesOfEntry.get(entry.subpath) ?? []), exported.name]);
      continue;
    }
    const contract = contractOf(entry, exported.name, target);
    if (contract !== undefined) {
      modules.set(exported.name, contract);
      continue;
    }
    if (!(target.flags & ts.SymbolFlags.Module)) {
      if (!ENTRIES_OF_VALUES.has(entry.subpath)) {
        throw new Error(`${entry.specifier} exports "${exported.name}", which is not a module`);
      }
      valuesOfEntry.set(entry.subpath, [
        ...(valuesOfEntry.get(entry.subpath) ?? []),
        exported.name,
      ]);
      continue;
    }
    const members = checker.getExportsOfModule(target);
    for (const member of members) symbols.set(`${exported.name}.${member.name}`, member);
    const declarations = target.declarations?.[0]?.getSourceFile().fileName ?? "";
    pathOfModule.set(`${entry.subpath === "." ? "." : entry.subpath}/${exported.name}`, {
      name: exported.name,
      file: `./${relative(coreRoot, declarations).replace(/\.d\.mts$/, ".mjs")}`,
    });
    modules.set(
      exported.name,
      members.map((member) => member.name),
    );
  }
  return modules;
}

// --- the names of params ---------------------------------------------------

interface Param {
  /** `undefined` for a param the definition does not name. */
  name: string | undefined;
  optional: boolean;
}

/** The params of each call signature of a definition, as its declaration names them. */
function signaturesOf(symbol: ts.Symbol): Param[][] {
  const signatures = checker.getTypeOfSymbol(resolved(symbol)).getCallSignatures();
  return signatures.map((signature) =>
    signature.parameters.flatMap((parameter): Param[] => {
      // The params of a definition are one rest param, a tuple whose labels are their names.
      const type = checker.getTypeOfSymbol(parameter);
      if (!checker.isTupleType(type)) return [{ name: undefined, optional: false }];
      const { elementFlags, labeledElementDeclarations } = (type as ts.TupleTypeReference).target;
      return elementFlags.map((flags, index) => {
        const name = labeledElementDeclarations?.[index]?.name;
        return {
          name: name !== undefined && ts.isIdentifier(name) ? name.text : undefined,
          optional: (flags & ts.ElementFlags.Optional) !== 0,
        };
      });
    }),
  );
}

/** The `###` headings of a page's `## Parameters` section, in order. */
function documentedParams(page: Page): string[] {
  const section = /^## Parameters\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(page.text)?.[1] ?? "";
  return [...section.matchAll(/^### (.+?)\s*$/gm)].map((heading) => heading[1] ?? "");
}

/**
 * Checks that a definition names its params and, when `page` is the page of that definition
 * alone, that the page documents them under those names. A param is optional when a variant
 * of the definition can be called without it.
 */
function checkParams(label: string, symbol: ts.Symbol | undefined, page: Page | undefined) {
  if (symbol === undefined) return;
  const signatures = signaturesOf(symbol);
  if (signatures.some((params) => params.some((param) => param.name === undefined))) {
    fail(`${label}: a param has no name, give its definition the names of its params`);
    return;
  }
  named++;
  if (page === undefined || page.title !== label) return;
  const longest = signatures.toSorted((a, b) => b.length - a.length)[0] ?? [];
  const expected = longest.map((param, index) => {
    const optional = signatures.some((params) => params[index]?.optional !== false);
    return `${param.name}${optional ? " (optional)" : ""}`;
  });
  const documented = documentedParams(page);
  if (expected.join(", ") !== documented.join(", ")) {
    fail(
      `${label}: ${page.slug} documents the params [${documented.join(", ")}], the definition names them [${expected.join(", ")}]`,
    );
  }
}

const runtime = new Map<string, Record<string, Record<string, unknown>>>();
for (const entry of entries) runtime.set(entry.subpath, await import(entry.specifier));

const wireName = (value: unknown, key: "method" | "kind"): string | undefined => {
  if (typeof value !== "function") return undefined;
  const name = (value as unknown as Record<string, unknown>)[key];
  return typeof name === "string" ? name : undefined;
};

/** Where each method is defined: the first namespace, in name order, to export that function. */
const definedIn = new Map<unknown, string>();
for (const modules of runtime.values()) {
  for (const moduleName of Object.keys(modules).toSorted()) {
    for (const value of Object.values(modules[moduleName] ?? {})) {
      if (wireName(value, "method") !== undefined && !definedIn.has(value)) {
        definedIn.set(value, moduleName);
      }
    }
  }
}
// `Wallet` re-exports from `Eth`, never the other way round.
for (const value of Object.values(runtime.get("./rpc")?.["Eth"] ?? {})) {
  if (wireName(value, "method") !== undefined) definedIn.set(value, "Eth");
}

let moduleCount = 0;
let named = 0;
let methods = 0;
let reExports = 0;
let subscriptions = 0;
let members = 0;
let constants = 0;

function checkMethod(home: string, namespace: string, name: string, wire: string) {
  const directory = `${home}${namespace.toLowerCase()}`;
  const page =
    byTitle(`${namespace}.${name}`) ??
    pages.find(
      (candidate) =>
        (candidate.slug === directory || candidate.slug.startsWith(`${directory}/`)) &&
        candidate.headings.has(name),
    );
  if (page === undefined) {
    fail(`${namespace}.${name}: no page titled "${namespace}.${name}" and no "${name}" heading`);
  } else if (!names(page.text, wire)) {
    fail(`${namespace}.${name}: ${page.slug} does not name the wire method ${wire}`);
  }
  checkParams(`${namespace}.${name}`, symbols.get(`${namespace}.${name}`), page);
}

function checkModule(
  entry: Entry,
  name: string,
  exported: string[],
  values: Record<string, unknown>,
) {
  moduleCount++;
  const home = HOME_OF_ENTRY[entry.subpath] ?? "";
  const isNamespace = Object.values(values).some(
    (value) => wireName(value, "method") !== undefined,
  );
  const documentation = pagesOfModule(name, home);
  const [main] = documentation;
  if (main === undefined) {
    fail(`${name}: no sidebar page is titled "${name}"`);
    return;
  }
  if (!under(main, home)) {
    fail(
      `${name}: exported by ${entry.specifier}, so its page belongs under ${home} (it is ${main.slug})`,
    );
  }
  for (const member of exported) {
    const value = values[member];
    const wire = wireName(value, "method");
    if (wire !== undefined) {
      const definedBy = definedIn.get(value);
      if (definedBy !== undefined && definedBy !== name) {
        reExports++;
        if (!names(main.text, member)) {
          fail(`${name}.${member}: re-exported from ${definedBy} but not named on ${main.slug}`);
        }
      } else {
        methods++;
        checkMethod(home, name, member, wire);
      }
      continue;
    }
    if (isNamespace && typeof value === "object" && value !== null) {
      // A namespace of subscription kinds (`Eth.subscribe`).
      const kinds = symbols.get(`${name}.${member}`);
      const kindSymbols = kinds === undefined ? [] : checker.getExportsOfModule(resolved(kinds));
      for (const [kindName, kind] of Object.entries(value)) {
        const kindWire = wireName(kind, "kind");
        if (kindWire === undefined) continue;
        subscriptions++;
        const page = byTitle(`${name}.${member}.${kindName}`);
        if (page === undefined) fail(`${name}.${member}.${kindName}: no page with that title`);
        else if (!names(page.text, kindWire)) {
          fail(`${name}.${member}.${kindName}: ${page.slug} does not name the kind ${kindWire}`);
        }
        checkParams(
          `${name}.${member}.${kindName}`,
          kindSymbols.find((symbol) => symbol.name === kindName),
          page,
        );
      }
      continue;
    }
    members++;
    if (!documentation.some((page) => documents(page, name, member))) {
      fail(`${name}.${member}: not named on ${documentation.map((page) => page.slug).join(", ")}`);
    }
  }
}

const summary: string[] = [];
for (const entry of entries) {
  const modules = modulesOf(entry);
  const values = runtime.get(entry.subpath) ?? {};
  const own = valuesOfEntry.get(entry.subpath) ?? [];
  for (const name of Object.keys(values)) {
    if (!modules.has(name) && !own.includes(name)) {
      fail(`${entry.specifier}: "${name}" has no declarations`);
    }
  }
  for (const [name, exported] of modules) checkModule(entry, name, exported, values[name] ?? {});
  const home = HOME_OF_ENTRY[entry.subpath] ?? "";
  for (const type of typesOfEntry.get(entry.subpath) ?? []) {
    const documented = pages.some((page) => under(page, home) && page.text.includes(`\`${type}\``));
    if (!documented) fail(`${entry.specifier}: the type \`${type}\` is on no page under ${home}`);
  }
  for (const value of own) {
    constants++;
    if (!(value in values)) fail(`${entry.specifier}: "${value}" is declared and not exported`);
    const documented = pages.some(
      (page) => under(page, home) && page.text.includes(`\`${value}\``),
    );
    if (!documented) fail(`${entry.specifier}: \`${value}\` is on no page under ${home}`);
  }
  summary.push(
    ENTRIES_OF_VALUES.has(entry.subpath)
      ? `${entry.specifier}: ${own.length} values`
      : `${entry.specifier}: ${modules.size} modules`,
  );
}

// --- the paths of single modules -------------------------------------------

// A program that emits declarations names a type through a module that exports it, and
// TypeScript finds no module behind `export * as`. And esbuild keeps every export of a
// namespace taken from an entry point, where from its own path it keeps what a program reads.
// So every module has a path of its own.
for (const [subpath, { name, file }] of pathOfModule) {
  const declared = modulePaths.get(subpath);
  if (declared !== file) {
    fail(
      `package.json: \`exports\` needs "${subpath}": "${file}" for ${name} (it has ${declared === undefined ? "no such path" : `"${declared}"`})`,
    );
  }
}
for (const [subpath, file] of modulePaths) {
  if (file.includes("/internal/")) {
    fail(`package.json: "${subpath}" opens ${file}, and nothing under internal is public`);
  } else if (!pathOfModule.has(subpath)) {
    fail(
      `package.json: "${subpath}" is neither an entry point nor the path of a module one exports`,
    );
  }
}
summary.push(`${modulePaths.size} modules with a path of their own`);

// Keep the caption, code highlight and picture on the same timeline.
function ordered(changes: ReadonlyArray<readonly [number, ...unknown[]]>, duration: number) {
  return changes.every(([at], i) => at >= 0 && at < duration && (!i || at > changes[i - 1][0]));
}

for (const { id, cues, code, duration } of runs) {
  const lines = code.split("\n");
  if (cues[0]?.[0] !== 0 || !ordered(cues, duration)) {
    fail(`Landing example ${id} needs increasing cue times starting at zero within its duration`);
  }
  for (const [, caption, line] of cues) {
    if (!lines[line - 1]?.trim())
      fail(`Landing example ${id} has no code for “${caption}” on line ${line}`);
  }
}

function checkDemo(name: string, demo: Demo, count: number) {
  const { api, moves } = demo;
  const fields = new Set(moves.map(([, , field]) => field));
  const peers = new Set(moves.flatMap(([action]) => destinations(action)));
  if (!api.trim() || moves.length !== count)
    fail(`${name} needs an API example and one move per step`);
  if (fields.size > 3 || peers.size > 2) fail(`${name} exceeds three values or two destinations`);
  for (const [action, input, field, result] of moves) {
    const values = Array.isArray(input) ? input : [input];
    if (
      !values.length ||
      values.length > (action === "dedupe" ? 4 : 3) ||
      values.some((value) => !value.trim()) ||
      !field.trim() ||
      !result.trim()
    )
      fail(`${name} needs inputs and a labelled result for ${action}`);
    if (destinations(action).length && typeof input !== "string")
      fail(`${name} needs one request per packet`);
    if (action === "both" && result.split(" · ").length !== 2)
      fail(`${name} needs one reply from each chain`);
    if (action === "fork" && values.length !== 3)
      fail(`${name} needs an ancestor, old tip and replacement`);
    if (action === "dedupe" && [...new Set(values)].join(" · ") !== result)
      fail(`${name} must emit each distinct log in input order`);
    if (action === "select" && !values.includes(result))
      fail(`${name} must select one of its inputs`);
  }
}

// --- the pages themselves --------------------------------------------------

const specifiers = new Set(opened.map(([subpath]) => specifierOf(subpath)));
const pendingTraces = new Set([...Object.keys(traces), "guides/reading"]);
const importPath = new RegExp(`${escape(PACKAGE)}(?:/[\\w-]+)*(?:\\.json)?`, "g");
for (const file of await contentFiles(contentDir)) {
  const rel = relative(contentDir, file);
  const source = await readFile(file, "utf8");
  const slug = rel.replace(/(?:\/index)?\.mdx?$/, "");
  const sections = source.match(/^#{2,6} Under the hood$/gim) ?? [];
  const players = source.match(/^<(?:Portfolio|Trace) \/>$/gm) ?? [];
  if (sections.length || players.length) {
    const player = slug === "guides/reading" ? "Portfolio" : "Trace";
    if (
      sections.length !== 1 ||
      players.length !== 1 ||
      players[0] !== `<${player} />` ||
      !pendingTraces.delete(slug)
    ) {
      fail(`${rel} needs one matching execution scene for its Under the hood section`);
    }
    for (const { label, steps, names, summary, exchange, example, demo } of traces[slug]?.paths ??
      []) {
      if (!summary?.trim()) fail(`${rel} needs a description for ${label}`);
      if (!traces[slug].family && !demo) fail(`${rel} needs a worked example for ${label}`);
      if (demo) checkDemo(`${rel} (${label})`, demo, steps.length);
      const duration = steps.length * 3;
      if (example && runs.find((run) => run.id === example)?.duration !== duration) {
        fail(`${rel} needs ${label} to match the duration of the landing example`);
      }
      if (exchange) {
        const { moves, slots } = exchange;
        if (
          moves[0]?.[0] !== 0 ||
          !ordered(moves, duration) ||
          !slots.length ||
          slots.some(([, ...updates]) => !ordered(updates, duration))
        ) {
          fail(
            `${rel} needs ${label} to start at zero and use increasing times within its duration`,
          );
        }
        for (const [, action, , value] of moves) {
          if (
            action === "encode" &&
            !/^[0-9a-f]{8}$/i.test(value.replace(/^0x/, "").replace("…", ""))
          ) {
            fail(`${rel} needs four visible bytes to animate encoding in ${label}`);
          }
        }
      }
      if (names.length !== steps.length || names.some((name) => !name || name.length > 8)) {
        fail(`${rel} needs one short stage name per step for ${label}`);
      }
      if (
        steps.length < 2 ||
        steps.some(([, text, operation]) => !text || !operation || operation.length > 24)
      ) {
        fail(`${rel} needs complete steps and short operation labels for ${label}`);
      }
    }
  }
  if (rel !== "index.mdx" && !inSidebar.has(file)) fail(`${rel} is not in the sidebar`);
  if (source.includes("STUB-PAGE")) fail(`${rel} is a placeholder`);
  for (const [path] of source.matchAll(importPath)) {
    if (path === `${PACKAGE}/package.json`) continue;
    // A page may name a path to say that it does not exist, on a line that says so.
    const line = source.split("\n").find((candidate) => candidate.includes(path)) ?? "";
    if (!specifiers.has(path) && !/does not (resolve|exist)/.test(line)) {
      fail(`${rel} names the import path ${path}, which the package does not export`);
    }
  }
}

for (const slug of pendingTraces) fail(`${slug} has a storyboard but no matching section`);
summary.push(`${Object.keys(traces).length + 1} execution scenes`);
console.log(
  [
    ...summary,
    `${moduleCount} modules (${contractCount} of them contracts), ${methods} methods, ${reExports} re-exported methods, ${subscriptions} subscription kinds`,
    `${named} definitions with every param named`,
    `${members} other exports (schemas, types, functions, classes)`,
    `${constants} values of an entry point (chains)`,
    `${pages.length} pages in the sidebar`,
  ].join("\n"),
);
if (failures.length > 0) {
  console.error(`\n${failures.length} gap(s):\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("every public module, export and method is documented.");
