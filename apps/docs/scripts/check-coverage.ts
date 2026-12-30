/**
 * Coverage gate for the docs site: every module the entry points of `@ethect/core`,
 * `@ethect/walletconnect` and `@ethect/ui` export, every export of each module and every JSON-RPC
 * method must be documented on a page that the sidebar reaches, in the part of the site that belongs
 * to its entry point.
 *
 * What is public is read from the built packages, not listed by hand:
 * - the entry points are the paths of its `exports` map built at the root of `dist` (`.`,
 *   `./chains`, `./coinbase`, `./ens`, `./erc4337`, `./mnemonic`, `./op-stack`,
 *   `./rpc`, `./safe`, `./siwe`, `./testing`), and those of the word lists (`./mnemonic/english`). Any other path is that of
 *   one module (`./Abi`, `./rpc/Log`), whose file has a name with a capital: TypeScript names the
 *   types of the module through it in a declaration it emits;
 * - the modules of an entry are the namespaces its declaration file exports (`Eth`, `Block`, …);
 * - a contract an entry exports (`Erc20`: a function with its definitions on it, and a path of
 *   its own whose module exports each definition alone) is checked as a module: every definition
 *   on it is one of its exports, and so is what its module exports beside them, as the errors of
 *   `OptimismPortal`. One that is at a single address, `GasPriceOracle`, is exported bound to it:
 *   an object with the same definitions on it;
 * - `@ethect/core/chains` gathers no module: what it exports are values, one per chain. Nor does
 *   `@ethect/walletconnect/apps`, with one per app of a phone, nor a word list: it is one value,
 *   `english` of `@ethect/core/mnemonic/english`. `@ethect/ui` exports its components beside its
 *   module, and `@ethect/ui/locales` one value per language;
 * - an import that is there for what it does exports nothing: `@ethect/ui/react`, which gives the tag
 *   its type, and `@ethect/ui/styles.css`;
 * - the exports of a module are what the type checker finds in it, types included;
 * - a method is an export that carries a `method` wire name, a subscription one with a `kind`.
 *
 * The rules:
 * - a module is documented where its entry point is: `@ethect/core` under `reference/`,
 *   `@ethect/core/coinbase` under `reference/coinbase/`, `@ethect/core/ens` under
 *   `reference/ens/`, `@ethect/core/erc4337` under `reference/erc4337/`,
 *   `@ethect/core/mnemonic` and its word lists under `reference/mnemonic/`,
 *   `@ethect/core/op-stack` under `reference/op-stack/`, `@ethect/core/rpc` under `rpc/`,
 *   `@ethect/core/safe` under `reference/safe/`, `@ethect/core/siwe` under `reference/siwe/`,
 *   `@ethect/core/testing` under `reference/testing/`, `@ethect/core/chains` under
 *   `reference/chains/`, `@ethect/walletconnect` under `walletconnect/`, and its apps under
 *   `walletconnect/apps/`, `@ethect/ui` under `ui/`, and its languages under `ui/languages/`:
 *   {@link HOME_OF_ENTRY} is the list;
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
 *   name. Two entry points may each export a module of one name (`Block`): each has its page,
 *   under its own part of the site;
 * - every export of such a module has a place of its own on the pages of the module: its page
 *   or, when that page is the overview of a folder, the pages of that folder. A place is one of:
 *   - a sidebar page of its entry point titled with it, `Call.dehydrate`. The export that has
 *     the name of its module, `AnvilNode.AnvilNode`, is what the page of the module is about;
 *   - a heading that names it, alone or in a list of names: `## recorded` on a family page,
 *     `### Tx.toJson` deeper down. A deeper heading writes the module: alone, it is a param;
 *   - a table cell that holds its name as code and nothing else, alone or in a list:
 *     `Block.Header` in a table of schemas, `Erc4626.name`, `Erc4626.symbol`, … in a table of
 *     definitions;
 *   - such a cell that links its name to where it is, in the index of a module:
 *     `[Call.recorded(effect)](/reference/call/dehydrate/#recorded)`, when the link leads
 *     there as below.
 *   The name in a sentence is no place: a page or a section can be deleted while another page
 *   still says the name;
 * - every link the pages of a module write around the name of one of its exports leads to its
 *   place, in a table or in a sentence. The name is written `Module.name`, or alone to an
 *   anchor of the same page (`[recorded](#recorded)`). With an anchor, the link leads to a
 *   sidebar page with that heading. Without one, to a sidebar page titled with the export or
 *   with a heading of it: a page that holds several exports is no place of one in particular;
 * - a type an entry point exports on its own (`_`) has a place, written alone, on a page of
 *   that entry point;
 * - a value an entry point exports on its own (`mainnet`, of `@ethect/core/chains`) has one
 *   the same way, or a page titled with it, as a component has. Only the entry points of
 *   {@link holdsValues} may export one: anywhere else a value belongs to a module;
 * - an entry point that exports nothing is named, as it is imported, on a page of its part of the
 *   site;
 * - every module has a path of its own: the one of its entry point followed by its name, and it
 *   opens the file of the module. It has no place of its own on the site: the pages of the
 *   module cover it. A path that opens anything else fails, a file under `internal` first of all;
 * - no page names an import path the packages do not export (`@ethect/core/Eth`);
 * - a field a sentence names as `fields.gas` is one of a public type: some property
 *   `fields` has a `gas`, or some type `Fields` has. A name after a module, `Tx.send`, is one of
 *   its exports. What an example of the page writes is left to the check of the examples, and
 *   what is not ours (`window.ethereum`) is listed in {@link ELSEWHERE};
 * - a row of a table is under its table: after an empty line, it is shown as text;
 * - no page says what was true in a version of a package: a changeset does;
 * - every page under src/content/docs is in the sidebar, and none is a placeholder.
 *
 * Requires the packages to be built first (`vp run -r build` at the repo root). Run via
 * `bun run check:coverage` or `vp run @ethect/docs#check:coverage`.
 */

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import type { Node } from "typescript/ast";
import {
  isClassDeclaration,
  isIdentifier,
  isMethodSignatureDeclaration,
  isNamespaceExport,
  isParameterDeclaration,
  isPropertyDeclaration,
  isPropertySignatureDeclaration,
  isVariableDeclaration,
} from "typescript/ast/is";
import {
  API,
  ElementFlags,
  ModuleKind,
  ModuleResolutionKind,
  SymbolFlags,
  TypeFlags,
  type Symbol as TsSymbol,
  type Type,
} from "typescript/sync";
import { createClient, custom, publicActions, testActions, walletActions } from "viem";

import { sidebar } from "../sidebar.mjs";
import { runs } from "../src/components/landing/examples.ts";
import { destinations, type Demo } from "../src/components/motion/demo.ts";
import { traces } from "../src/components/motion/trace.ts";

const docsRoot = fileURLToPath(new URL("..", import.meta.url));
const contentDir = join(docsRoot, "src/content/docs");
const PACKAGES = ["@ethect/core", "@ethect/walletconnect", "@ethect/ui"];
/** What the messages below call the low-level layer by. */
const RPC = "@ethect/core/rpc";

/** Where the modules of each entry point are documented: the slug prefix of their pages. */
const HOME_OF_ENTRY: Record<string, string> = {
  "@ethect/core": "reference/",
  "@ethect/core/chains": "reference/chains/",
  "@ethect/core/coinbase": "reference/coinbase/",
  "@ethect/core/ens": "reference/ens/",
  "@ethect/core/erc4337": "reference/erc4337/",
  "@ethect/core/mnemonic": "reference/mnemonic/",
  "@ethect/core/op-stack": "reference/op-stack/",
  "@ethect/core/rpc": "rpc/",
  "@ethect/core/safe": "reference/safe/",
  "@ethect/core/siwe": "reference/siwe/",
  "@ethect/core/testing": "reference/testing/",
  "@ethect/walletconnect": "walletconnect/",
  "@ethect/walletconnect/apps": "walletconnect/apps/",
  "@ethect/walletconnect/wallet": "walletconnect/wallet/",
  "@ethect/walletconnect/relay": "walletconnect/relay/",
  "@ethect/walletconnect/server": "walletconnect/server/",
  "@ethect/ui": "ui/",
  "@ethect/ui/locales": "ui/languages/",
  "@ethect/ui/react": "ui/element/",
  "@ethect/ui/styles.css": "ui/",
};

/** The path of a word list, `@ethect/core/mnemonic/english`, opens a file of this folder. */
const WORDLISTS = "./dist/mnemonic/wordlists/";

/**
 * Whether an entry point exports values on their own: one constant per chain, per app of a phone or
 * per language, the one list of words, or the components of an interface beside its module.
 */
const holdsValues = ({ specifier, file }: Opened) =>
  [
    "@ethect/core/chains",
    "@ethect/walletconnect/apps",
    "@ethect/ui",
    "@ethect/ui/locales",
  ].includes(specifier) || file.startsWith(WORDLISTS);

/** Where an entry point is documented. The word lists are on the pages of the seed phrases. */
const homeOf = ({ specifier, file }: Opened): string | undefined =>
  HOME_OF_ENTRY[file.startsWith(WORDLISTS) ? "@ethect/core/mnemonic" : specifier];

// --- the documentation -----------------------------------------------------

/** A heading of a page, `##` or deeper: its level, and its text without code marks or links. */
interface Heading {
  level: number;
  text: string;
}

/**
 * A table cell whose whole content is names written as code, alone or in a list:
 * `` `Block.Header` ``, `` `Erc4626.name`, `Erc4626.symbol`, … ``. Each name keeps the link it is
 * written under, if any: `` [`Call.dehydrate`](/reference/call/dehydrate/) ``.
 */
interface Cell {
  names: Array<{ code: string; link: string | undefined }>;
}

interface Page {
  slug: string;
  /** What the title names: the title itself, or what it ends with between parentheses. */
  title: string;
  /** The text of each heading from `##` to `####`, without code marks. */
  headings: Set<string>;
  /** Every heading from `##` down, in order. */
  outline: Heading[];
  /** The anchor of each heading, as the site makes it: `### Tx.toJson` is `#txtojson`. */
  anchors: Set<string>;
  /** The table cells that hold nothing but names. */
  cells: Cell[];
  /**
   * Every link around names written as code, in a sentence or in a table:
   * `` [`Transport.metrics`](#metrics) ``, `` [`Call.fresh`, `Call.uncached`](/reference/call/options/#fresh) ``.
   */
  links: Array<{ code: string; link: string }>;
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
  const outline: Heading[] = [];
  const anchors = new Set<string>();
  const cells: Cell[] = [];
  const links: Page["links"] = [];
  let inFence = false;
  for (const line of source.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) continue;
    for (const [, text = "", link = ""] of line.matchAll(LINK)) {
      if (!NAMES.test(text.replace(CODE, "X"))) continue;
      for (const [, code = ""] of text.matchAll(CODE)) links.push({ code, link });
    }
    const heading = /^(#{2,6})\s+(.+?)\s*$/.exec(line);
    if (heading) {
      const [, marks = "", raw = ""] = heading;
      if (marks.length <= 4) headings.add(raw.replaceAll("`", ""));
      const text = raw.replace(LINK, "$1").replaceAll("`", "");
      outline.push({ level: marks.length, text });
      anchors.add(anchorOf(text, anchors));
    } else if (/^\|.*\|\s*$/.test(line) && !/^\|[\s|:-]+\|\s*$/.test(line)) {
      const row = line.trim().slice(1, -1);
      for (const cell of row.split(/(?<!\\)\|/)) {
        const names = namesIn(cell.trim());
        if (names !== undefined) cells.push({ names });
      }
    }
  }
  return { slug, title, headings, outline, anchors, cells, links, text: source };
}

const LINK = /\[([^\]]*)\]\(([^)\s]+)\)/g;
const CODE = /`([^`]+)`/g;
/** Names written as code are all there is, `X` standing for each: `X`, `X, X and X`, `X, …`. */
const NAMES = /^X(?:\s*(?:,|and|or|…)\s*X)*(?:,?\s*…)?$/;

/**
 * The anchor the site gives a heading, as GitHub's slugger makes it: lower case, punctuation
 * dropped, spaces as hyphens, and a number after a second heading of the same text.
 */
function anchorOf(text: string, taken: ReadonlySet<string>): string {
  const base = text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replaceAll(" ", "-");
  let anchor = base;
  for (let n = 1; taken.has(anchor); n++) anchor = `${base}-${n}`;
  return anchor;
}

/**
 * The names a table cell holds, when names written as code are all it holds: one, or a list
 * of them joined by commas, "and", "or" or an ellipsis. Anything else in the cell, a word or a
 * link around words, makes it a description, and gives `undefined`.
 */
function namesIn(cell: string): Cell["names"] | undefined {
  if (!NAMES.test(cell.replace(LINK, "$1").replace(CODE, "X"))) return undefined;
  const linked = [...cell.matchAll(LINK)].flatMap(([, text = "", link]) =>
    [...text.matchAll(CODE)].map(([, code = ""]) => ({ code, link })),
  );
  const alone = [...cell.replace(LINK, "").matchAll(CODE)].map(([, code = ""]) => ({
    code,
    link: undefined,
  }));
  return [...linked, ...alone];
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

/** A name and what may follow it: `Tx.toJson`, `Call.Read<A, E>`, `Erc20.balanceOf(owner)`. */
const NAME = /^[\w$]+(?:\.[\w$]+)*(?:<.*>)?(?:\(.*\))?$/;

/**
 * Whether a name, written as code or in a heading, stands for the export `member` of `module`:
 * `Tx.toJson`, `Call.Read<A, E>`, `Erc20.balanceOf(owner)`,
 * `Erc721["safeTransferFrom(address,address,uint256)"]`, and `toJson` alone where `bare`. The
 * export of an entry point, `mainnet`, has no module: it is always written alone.
 */
function standsFor(written: string, module: string, member: string, bare: boolean): boolean {
  const text = written.trim();
  if (module === "") return text === member;
  if (text === `${module}["${member}"]` || text === `${module}.${member}`) return true;
  if (!NAME.test(text)) return false;
  const name = /^[\w$]+(?:\.[\w$]+)*/.exec(text)?.[0];
  return name === `${module}.${member}` || (bare && name === member);
}

/**
 * Whether a heading of the page names the export, alone or in a list of names: `## recorded`,
 * `## fresh, uncached`, `### Abi.schema and Abi.fromSchema`. A heading of words is about
 * something else, even with the name in it (`### Call.all on it`). A `##` heading may name the
 * export alone. A deeper one names it with its module, `### Tx.toJson`: written alone it is a
 * param (`### block (optional)`) or a part of a section.
 */
const headingNames = (page: Page, module: string, member: string) =>
  page.outline.some(({ level, text }) => {
    const parts = text.split(/,\s*|\s+and\s+/);
    return (
      parts.every((part) => NAME.test(part.trim())) &&
      parts.some((part) => standsFor(part, module, member, module === "" || level === 2))
    );
  });

/** How an export has a place of its own. */
type Place = "title" | "heading" | "cell" | "link";

/**
 * Where a page gives the export `member` of `module` a place of its own, written there: the
 * page is titled `Module.member`, a heading names it, or a table cell holds its name with no
 * link (`` `Block.Header` `` in the table of schemas). The export that has the name of its
 * module, `AnvilNode.AnvilNode`, is what the page titled with the module is about, and so is the
 * export of an entry point, `WalletButton`, of the page titled with it. The word alone in prose, or
 * the name written in a sentence, is not a place: a section can be deleted around it.
 */
function placeOn(page: Page, module: string, member: string): Place | undefined {
  if (page.title === (module === "" || member === module ? member : `${module}.${member}`)) {
    return "title";
  }
  if (headingNames(page, module, member)) return "heading";
  const inCell = page.cells.some((cell) =>
    cell.names.some(
      ({ code, link }) => link === undefined && standsFor(code, module, member, false),
    ),
  );
  return inCell ? "cell" : undefined;
}

/**
 * Why a link a page writes an export under leads to no place of it, or `undefined` when it
 * does. With an anchor, the page it names must be in the sidebar with that heading:
 * `` [`Call.recorded(effect)`](/reference/call/dehydrate/#recorded) ``. Without one, that page
 * must give the export a place of its own: a link from the index of a module to a page that
 * holds several does not stand for a heading deleted there.
 */
function deadEnd(from: Page, link: string, module: string, member: string): string | undefined {
  const [path = "", anchor = ""] = link.split("#");
  const slug = path === "" ? from.slug : path.replace(/^\/+|\/+$/g, "");
  const target = pages.find((page) => page.slug === slug);
  if (target === undefined) return "which is no page of the sidebar";
  if (anchor !== "") {
    return target.anchors.has(anchor) ? undefined : `and ${target.slug} has no such heading`;
  }
  const place = placeOn(target, module, member);
  return place === "title" || place === "heading"
    ? undefined
    : `and ${target.slug} has no title or heading of it`;
}

/**
 * How the pages give an export a place of its own: a page titled with it among `titled`, or
 * one of `documentation` that writes it there, or that links its name to where it is from a
 * table of names, the index of a module. And the links to it on those pages, in a table or in a
 * sentence, that lead nowhere, each with why: a name linked to a heading deleted since.
 */
function placeOf(
  documentation: Page[],
  titled: Page[],
  module: string,
  member: string,
): { place: Place | undefined; deadEnds: string[] } {
  let place: Place | undefined =
    module !== "" && titled.some((page) => page.title === `${module}.${member}`)
      ? "title"
      : undefined;
  for (const page of documentation) place ??= placeOn(page, module, member);
  const deadEnds: string[] = [];
  for (const page of documentation) {
    const inIndex = new Set(page.cells.flatMap((cell) => cell.names.map(({ link }) => link)));
    const dead = new Set<string>();
    for (const { code, link } of page.links) {
      // The name alone is the export's where the link stays on the page,
      // `[`recorded`](#recorded)`. Elsewhere it may be a module: `[`Account`](/rpc/types/account/)`.
      if (!standsFor(code, module, member, link.startsWith("#")) || dead.has(link)) continue;
      const why = deadEnd(page, link, module, member);
      if (why === undefined) {
        if (inIndex.has(link)) place ??= "link";
      } else {
        dead.add(link);
        deadEnds.push(`${page.slug} links it to ${link}, ${why}`);
      }
    }
  }
  return { place, deadEnds };
}

const placed: Record<Place, number> = { title: 0, heading: 0, cell: 0, link: 0 };

/**
 * Fails unless the pages give an export a place of its own, and every link they write its name
 * under leads there. Names the export, and where it was looked for or which link is dead. An
 * export of an entry point is written alone, a word other pages use too (`base`): only its
 * place is checked.
 */
function checkPlace(
  label: string,
  documentation: Page[],
  titled: Page[],
  module: string,
  member: string,
  where: string,
) {
  const { place, deadEnds } = placeOf(documentation, titled, module, member);
  const links = deadEnds.join("; ");
  if (place === undefined) {
    const title = `no page titled "${module === "" ? "" : `${module}.`}${member}", `;
    fail(`${label}: ${title}no heading or table cell of it on ${where}${links && `; ${links}`}`);
    return;
  }
  placed[place]++;
  if (module !== "" && links !== "") fail(`${label}: ${links}`);
}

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
    ? [home, ...pages.filter((page) => page.slug.startsWith(`${home.slug}/`))]
    : [home];
}

// --- the library -----------------------------------------------------------

/** A path of the `exports` map of a package. */
interface Opened {
  /** What a program imports it by: `@ethect/core`, `@ethect/core/rpc`, `@ethect/core/Abi`. */
  specifier: string;
  /** The folder of its package. */
  root: string;
  /** The file it opens, from that folder: `./dist/abi/Abi.mjs`. */
  file: string;
}

interface Entry extends Opened {
  declarations: string;
}

const opened: Opened[] = [];
for (const name of PACKAGES) {
  const root = dirname(fileURLToPath(import.meta.resolve(`${name}/package.json`)));
  const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
    exports: Record<string, string | { default: string }>;
  };
  for (const [subpath, target] of Object.entries(manifest.exports)) {
    if (subpath === "./package.json") continue;
    const file = typeof target === "string" ? target : target.default;
    opened.push({ specifier: `${name}${subpath.slice(1)}`, root, file });
  }
}
/** A style sheet has nothing to read: no module, no value and no type. */
const isSheet = ({ file }: Opened) => file.endsWith(".css");
/**
 * An entry point gathers modules, and is built at the root of `dist`: `./dist/rpc.mjs`. A word
 * list is one too, wherever it is built: no entry point exports it. A module that is built there has
 * its own name, with a capital: `./dist/WalletUi.mjs`.
 */
const isEntry = (path: Opened) =>
  !isSheet(path) && (/^\.\/dist\/[a-z][^/]*$/.test(path.file) || path.file.startsWith(WORDLISTS));
/** The other paths, each with the file it opens: `@ethect/core/Abi` opens `./dist/abi/Abi.mjs`. */
const modulePaths = new Map(
  opened
    .filter((path) => !isEntry(path) && !isSheet(path))
    .map(({ specifier, file }) => [specifier, file]),
);
const entries: Entry[] = opened
  .filter(isEntry)
  .map((path) => ({ ...path, declarations: declarationsOf(path) }));
function declarationsOf({ root, file }: Opened) {
  return join(root, file.replace(/\.mjs$/, ".d.mts"));
}
for (const path of [...entries, ...opened.filter(isSheet)]) {
  if (homeOf(path) === undefined) {
    fail(`the entry point "${path.specifier}" has no place on the site: add it to HOME_OF_ENTRY`);
  }
}

// The exports of every module, types included, as the type checker resolves them: through
// `export *`, renames and re-exported namespaces alike.
using api = new API();
using snapshot = api.createSnapshot({
  createPrograms: [
    {
      rootFiles: entries.map((entry) => entry.declarations),
      compilerOptions: {
        module: ModuleKind.NodeNext,
        moduleResolution: ModuleResolutionKind.NodeNext,
        noEmit: true,
        skipLibCheck: true,
        types: [],
      },
    },
  ],
});
const [project] = snapshot.getProjects();
if (project === undefined) throw new Error("the compiler made no project of the declarations");
const { program, checker } = project;

/** The symbol of each export of each module, under `Module.export`. */
const symbols = new Map<string, TsSymbol>();
const resolved = (symbol: TsSymbol) =>
  symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
/** The file that declares a symbol first. */
const fileDeclaring = (symbol: TsSymbol) =>
  symbol.declarations[0]?.resolve()?.getSourceFile().fileName ?? "";
/** Asks once for each key: a question to the compiler goes to another process, and types repeat. */
const once = <A, B>(ask: (key: A) => B): ((key: A) => B) => {
  const known = new Map<A, B>();
  return (key) => {
    if (!known.has(key)) known.set(key, ask(key));
    return known.get(key)!;
  };
};
const propertiesOf = once((type: Type) => checker.getPropertiesOfType(type));
/** The type of a value or of a field, without `undefined`. */
const typeOf = once((symbol: TsSymbol) =>
  checker.getNonNullableType(checker.getTypeOfSymbol(symbol)),
);
/** The types of a union, or the type itself. */
const eachOf = (type: Type): ReadonlyArray<Type> => (type.isUnionType() ? type.getTypes() : [type]);

/** The types an entry point exports on its own, by entry point: `_`, `Language`. */
const typesOfEntry = new Map<string, string[]>();

/**
 * The values an entry point exports on its own, by entry point: the chains of `chains`, and the
 * components of `@ethect/ui`. One that is a type too, as the events of a component, is there once.
 */
const valuesOfEntry = new Map<string, string[]>();

/** The path each module has, with the file it is built to. */
const pathOfModule = new Map<string, { name: string; file: string }>();

/** The contracts an entry point exports, `Erc20`, by `Module.name`: checked as modules are. */
let contractCount = 0;

/**
 * A contract an entry point exports, `Erc20`: a function with its definitions on it, which has
 * a path of its own (`@ethect/core/Erc20`) whose module exports the contract and each of its definitions
 * alone. It is documented as a module is: every definition on it is an export to name, and so is
 * anything else its module exports. One bound to its address, `GasPriceOracle`, is an object and
 * no function. Gives the names of its exports, or `undefined` for a value that is no contract.
 *
 * What makes it one is checked, not assumed: a function at run time has a call signature in its
 * type, it holds definitions, and its module exports each of them alone. A value that fails any
 * of these is reported, never skipped.
 */
function contractOf(entry: Entry, name: string, target: TsSymbol): string[] | undefined {
  if (target.flags & SymbolFlags.Module || target.flags & SymbolFlags.TypeAlias) {
    return undefined;
  }
  const value = runtime.get(entry.specifier)?.[name] as unknown;
  const isBound = typeof value === "object" && value !== null;
  if (typeof value !== "function" && !isBound) return undefined;
  const path = `${entry.specifier}/${name}`;
  const file = modulePaths.get(path);
  if (file === undefined) return undefined;
  const type = checker.getTypeOfSymbol(target);
  if (!isBound && type.getCallSignatures().length === 0) return undefined;
  contractCount++;
  const definitions = checker
    .getPropertiesOfType(type)
    .map((property) => property.name)
    .filter((key) => (isBound ? key in value : Object.hasOwn(value, key)));
  if (definitions.length === 0) fail(`${name}: a contract with no definition on it`);
  const source = program.getSourceFile(declarationsOf({ ...entry, file }));
  const own = source && checker.getSymbolAtLocation(source);
  const alone = own === undefined ? [] : checker.getExportsOfModule(own);
  for (const symbol of alone) symbols.set(`${name}.${symbol.name}`, symbol);
  const exportedAlone = new Set(alone.map((symbol) => symbol.name));
  if (!exportedAlone.has(name)) fail(`${path}: does not export the contract ${name}`);
  for (const definition of definitions) {
    if (!exportedAlone.has(definition)) {
      fail(`${name}.${definition}: on the contract, and not exported alone by ${path}`);
    }
  }
  pathOfModule.set(path, {
    name,
    file: `./${relative(entry.root, fileDeclaring(target)).replace(/\.d\.mts$/, ".mjs")}`,
  });
  return [
    ...definitions,
    ...[...exportedAlone].filter((other) => other !== name && !definitions.includes(other)),
  ];
}

/** The modules an entry point exports, each with the names it exports. */
function modulesOf(entry: Entry): Map<string, string[]> {
  const source = program.getSourceFile(entry.declarations);
  const symbol = source && checker.getSymbolAtLocation(source);
  if (symbol === undefined) throw new Error(`no exports found in ${entry.declarations}`);
  const modules = new Map<string, string[]>();
  for (const exported of checker.getExportsOfModule(symbol)) {
    const target = resolved(exported);
    const isType = target.flags & (SymbolFlags.TypeAlias | SymbolFlags.Interface);
    if (isType && !(target.flags & SymbolFlags.Value)) {
      typesOfEntry.set(entry.specifier, [
        ...(typesOfEntry.get(entry.specifier) ?? []),
        exported.name,
      ]);
      continue;
    }
    const contract = contractOf(entry, exported.name, target);
    if (contract !== undefined) {
      modules.set(exported.name, contract);
      continue;
    }
    if (!(target.flags & SymbolFlags.Module)) {
      if (!holdsValues(entry)) {
        throw new Error(`${entry.specifier} exports "${exported.name}", which is not a module`);
      }
      valuesOfEntry.set(entry.specifier, [
        ...(valuesOfEntry.get(entry.specifier) ?? []),
        exported.name,
      ]);
      continue;
    }
    const members = checker.getExportsOfModule(target);
    for (const member of members) symbols.set(`${exported.name}.${member.name}`, member);
    const declarations = fileDeclaring(target);
    pathOfModule.set(`${entry.specifier}/${exported.name}`, {
      name: exported.name,
      file: `./${relative(entry.root, declarations).replace(/\.d\.mts$/, ".mjs")}`,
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
function signaturesOf(symbol: TsSymbol): Param[][] {
  const signatures = checker.getTypeOfSymbol(resolved(symbol)).getCallSignatures();
  return signatures.map((signature) =>
    signature.getParameters().flatMap((parameter): Param[] => {
      // The params of a definition are one rest param, a tuple whose labels are their names.
      const type = checker.getTypeOfSymbol(parameter);
      if (!type.isTupleType()) {
        // A signature written by hand has a param for each.
        const written = parameter.valueDeclaration?.resolve();
        const named = written !== undefined && isParameterDeclaration(written);
        if (!named || written.dotDotDotToken !== undefined)
          return [{ name: undefined, optional: false }];
        return [{ name: parameter.name, optional: written.questionToken !== undefined }];
      }
      const { elementFlags, labeledElementDeclarations } = type.getTarget();
      return elementFlags.map((flags, index) => {
        const name = labeledElementDeclarations?.[index]?.resolve()?.name;
        return {
          name: name !== undefined && isIdentifier(name) ? name.text : undefined,
          optional: (flags & ElementFlags.Optional) !== 0,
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
function checkParams(label: string, symbol: TsSymbol | undefined, page: Page | undefined) {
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
for (const entry of entries) runtime.set(entry.specifier, await import(entry.specifier));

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
for (const value of Object.values(runtime.get(RPC)?.["Eth"] ?? {})) {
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
  const home = homeOf(entry) ?? "";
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
    const where = documentation.length > 1 ? `${main.slug} and the pages under it` : main.slug;
    const titled = pages.filter((page) => under(page, home));
    checkPlace(`${name}.${member}`, documentation, titled, name, member, where);
  }
}

const summary: string[] = [];
for (const entry of entries) {
  const modules = modulesOf(entry);
  const values = runtime.get(entry.specifier) ?? {};
  const own = valuesOfEntry.get(entry.specifier) ?? [];
  for (const name of Object.keys(values)) {
    if (!modules.has(name) && !own.includes(name)) {
      fail(`${entry.specifier}: "${name}" has no declarations`);
    }
  }
  for (const [name, exported] of modules) checkModule(entry, name, exported, values[name] ?? {});
  const home = homeOf(entry) ?? "";
  const pagesOfEntry = pages.filter((page) => under(page, home));
  const where = `the pages under ${home}`;
  for (const type of typesOfEntry.get(entry.specifier) ?? []) {
    checkPlace(`${entry.specifier}: the type ${type}`, pagesOfEntry, [], "", type, where);
  }
  for (const value of own) {
    constants++;
    if (!(value in values)) fail(`${entry.specifier}: "${value}" is declared and not exported`);
    checkPlace(`${entry.specifier}: ${value}`, pagesOfEntry, [], "", value, where);
  }
  const isNothing = modules.size + own.length === 0;
  if (isNothing) checkNamed(entry);
  const counts = [
    ...(modules.size > 0 ? [`${modules.size} modules`] : []),
    ...(own.length > 0 ? [`${own.length} values`] : []),
  ];
  summary.push(`${entry.specifier}: ${isNothing ? "nothing to name" : counts.join(", ")}`);
}
for (const sheet of opened.filter(isSheet)) checkNamed(sheet);

/** What exports nothing is still imported: a page of its part of the site says by what name. */
function checkNamed(path: Opened) {
  const home = homeOf(path) ?? "";
  if (!pages.some((page) => under(page, home) && page.text.includes(path.specifier))) {
    fail(`${path.specifier}: no page under ${home} names it`);
  }
}

// --- the paths of single modules -------------------------------------------

// A program that emits declarations names a type through a module that exports it, and
// TypeScript finds no module behind `export * as`. And esbuild keeps every export of a
// namespace taken from an entry point, where from its own path it keeps what a program reads.
// So every module has a path of its own.
for (const [path, { name, file }] of pathOfModule) {
  const declared = modulePaths.get(path);
  if (declared !== file) {
    fail(
      `package.json: \`exports\` needs the path ${path}, which opens "${file}", for ${name} (it has ${declared === undefined ? "no such path" : `"${declared}"`})`,
    );
  }
}
for (const [path, file] of modulePaths) {
  if (file.includes("/internal/")) {
    fail(`package.json: "${path}" opens ${file}, and nothing under internal is public`);
  } else if (!pathOfModule.has(path)) {
    fail(`package.json: "${path}" is neither an entry point nor the path of a module one exports`);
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

// --- the fields the sentences name -----------------------------------------

/**
 * What a sentence may write as `a.b` with no public type behind it, by its first name or whole:
 * the objects of a platform, of Solidity, of viem or of a test runner, the keys of ENS records,
 * and the variables of the examples whose type has another name.
 */
const ELSEWHERE = new Set([
  ...["window", "document", "navigator", "localStorage", "sessionStorage", "location"],
  ...["globalThis", "process", "console", "crypto", "import", "headers", "node", "bun"],
  // a `ManagedRuntime`, and the function a transport hands over
  ...["runtime", "transport.request"],
  ...["it", "vi", "abi", "msg", "org", "com", "cb", "build"],
  ...["tx.origin", "tx.gasprice", "tx.wait", "batch.multicall", "error.walk", "data.errorName"],
  // the attributes of a span, as OpenTelemetry names them
  ...["http", "url.scheme", "server.address", "server.port"],
  // what a decoding failed with: a `SchemaError` of Effect
  "cause.issue",
  // the name of the function of any call
  ...["call.data", "call.fn", "data.fn", "fn.name"],
  // what a node nests, and the field `message` an error keeps as `message_`
  ...["data.data", "error.message_"],
  // the item of an `Ev` stream, a token an example reads
  ...["deposit.log", "deposit.owner", "approval.approved", "token.balance"],
]);

/**
 * The names of the properties and values the package declares, each with its fields. Of the
 * params only `options` is one: the name of another is not written by who calls.
 */
const fieldsOf = new Map<string, Set<string>>();
const addFields = (name: string, symbols: ReadonlyArray<TsSymbol>) => {
  const fields = fieldsOf.get(name) ?? new Set();
  fieldsOf.set(name, fields);
  for (const symbol of symbols) fields.add(symbol.name);
};
const declaresFields = (node: Node): void => {
  if (
    (isPropertySignatureDeclaration(node) ||
      isPropertyDeclaration(node) ||
      isMethodSignatureDeclaration(node) ||
      isVariableDeclaration(node) ||
      (isParameterDeclaration(node) && node.name.getText() === "options")) &&
    isIdentifier(node.name)
  ) {
    const type = checker.getNonNullableType(checker.getTypeAtLocation(node));
    // of a union, what any of its types has
    for (const each of eachOf(type)) {
      addFields(node.name.text, propertiesOf(each));
    }
  }
  // `error.call`: a field of one of the errors
  if (isClassDeclaration(node) && node.name !== undefined) {
    const properties = propertiesOf(checker.getTypeAtLocation(node));
    if (properties.some(({ name }) => name === "cause" || name === "stack")) {
      addFields("error", properties);
    }
  }
  // `Eth.subscribe.logs`: a module in a module
  if (isNamespaceExport(node)) {
    const symbol = checker.getSymbolAtLocation(node.name);
    if (symbol !== undefined) {
      addFields(node.name.text, checker.getExportsOfModule(resolved(symbol)));
    }
  }
  node.forEachChild(declaresFields);
};
for (const name of program.getSourceFileNames()) {
  if (!entries.some(({ root }) => name.startsWith(join(root, "dist")))) continue;
  const file = program.getSourceFile(name);
  if (file !== undefined) declaresFields(file);
}

/**
 * What a sentence calls a value of a type: `Tx.SimulateOptions` is `simulateOptions`, or
 * `options`. The name as it is stays a name too: `Tx.Reverted` has a `schema`.
 */
const calledAs = (name: string) => {
  const words = name.split(/(?=[A-Z][a-z])/);
  return [
    name,
    ...words.map((_, at) =>
      words
        .slice(at)
        .join("")
        .replace(/^[A-Z]/, lowered),
    ),
  ];
};
/** What the pages call a contract of each kind, and a value of a type when it is not its name. */
const VARIABLES: Record<string, ReadonlyArray<string>> = {
  "Connection.State": ["connection"],
  "Transaction.Transaction": ["tx"],
  Erc20: ["token", "usdc", "weth"],
  Erc721: ["token", "nft"],
  Erc1155: ["token"],
  Erc6909: ["tokens", "claims"],
  Erc4626: ["token", "vault"],
};
/** How deep each type was when it was looked at. */
const nested = new Map<Type, number>();
/** The fields of the objects of a type, which a Schema declares with no name of their own. */
const addNested = (type: Type, depth = 0): void => {
  // seen from as near or nearer: there is nothing more to add
  if ((nested.get(type) ?? Infinity) <= depth) return;
  nested.set(type, depth);
  if (type.isUnionType()) return type.getTypes().forEach((each) => addNested(each, depth));
  for (const property of propertiesOf(type)) {
    const inner = typeOf(property);
    for (const each of eachOf(inner)) {
      if (checker.isArrayLikeType(each)) {
        const item = each.getNumberIndexType();
        if (item !== undefined && depth < 2) addNested(item, depth + 1);
        continue;
      }
      if (!(each.flags & TypeFlags.Object) || each.getCallSignatures().length > 0) continue;
      addFields(property.name, propertiesOf(each));
      if (depth < 2) addNested(each, depth + 1);
    }
  }
};
const lowered = (letter: string) => letter.toLowerCase();
for (const [path, symbol] of symbols) {
  const target = resolved(symbol);
  const name = path.split(".").at(-1)!;
  // the type and the value of one name, and what each type of a union has
  const types = [
    ...(target.flags & SymbolFlags.Type ? [checker.getDeclaredTypeOfSymbol(target)] : []),
    ...(target.flags & SymbolFlags.Value ? [checker.getTypeOfSymbol(target)] : []),
  ].flatMap(eachOf);
  for (const each of [...calledAs(name), ...(VARIABLES[path] ?? [])]) {
    for (const type of types) addFields(each, propertiesOf(type));
  }
  if (target.flags & SymbolFlags.Type) addNested(checker.getDeclaredTypeOfSymbol(target));
  // `Tx.Handle.Status`: a type in the namespace of another
  if (target.flags & SymbolFlags.Namespace) addFields(name, checker.getExportsOfModule(target));
  // `Tx.send`, and a contract by the name of its module or as a token is called
  const [module = ""] = path.split(".");
  addFields(module, [symbol]);
  for (const each of VARIABLES[module] ?? []) addFields(each, [symbol]);
}
/** The modules: a name after one of them is one of its exports. */
const moduleNames = new Set([...symbols.keys()].map((path) => path.split(".")[0]!));

/** What a client of viem has, which the pages for who comes from viem name. */
const viemClient = createClient({ transport: custom({ request: async () => undefined }) })
  .extend(publicActions)
  .extend(walletActions)
  .extend(testActions({ mode: "anvil" }));
fieldsOf.set("client", new Set(Object.keys(viemClient)));

const FENCE = /^( *)(`{3,})[\s\S]*?^\1\2 *$/gm;

/** The code of the sentences and the tables of a page: what is in a fence is type-checked. */
const outsideFences = (source: string) =>
  source.replace(FENCE, (fence) => fence.replace(/[^\n]/g, ""));

/** `Effect.gen`, `Vault.deposit`: a module of Effect, or a contract of an example. */
const isForeign = (name: string) => /^[A-Z]/.test(name) && !moduleNames.has(name);

/** Whether `name` has a field `field`, as far as this script knows what it is. */
const hasField = (name: string, field: string) =>
  field === "pipe" || ELSEWHERE.has(`${name}.${field}`) || fieldsOf.get(name)?.has(field) === true;

/**
 * The fields of the variables of the examples of a page, by name: of what a function of the
 * package gives, and of what is written with its type. After `const page = yield* TestSafe.make(…)`
 * or `(page: TestSafe.TestSafe) =>`, a sentence of that page may say `page.sign`.
 */
function variablesOf(fences: string) {
  const variables = new Map<string, Set<string>>();
  const add = (name: string, type: Type) => {
    const fields = variables.get(name) ?? new Set();
    variables.set(name, fields);
    for (const property of propertiesOf(type)) fields.add(property.name);
  };
  for (const [, name = "", path = ""] of fences.matchAll(
    /\bconst (\w+) = (?:yield\* )?([A-Z]\w*\.\w+)\(/g,
  )) {
    const symbol = symbols.get(path);
    if (symbol === undefined) continue;
    for (const signature of checker.getTypeOfSymbol(resolved(symbol)).getCallSignatures()) {
      const type = checker.getReturnTypeOfSignature(signature);
      // what an Effect succeeds with, or the value itself
      const isEffect = type.getSymbol()?.name === "Effect";
      const given = isEffect
        ? type.isTypeReference()
          ? checker.getTypeArguments(type)[0]
          : undefined
        : type;
      if (given !== undefined) add(name, given);
    }
  }
  for (const [, name = "", path = ""] of fences.matchAll(/\b(\w+): ([A-Z]\w*\.\w+)/g)) {
    const symbol = symbols.get(path);
    if (symbol !== undefined && resolved(symbol).flags & SymbolFlags.Type) {
      add(name, checker.getDeclaredTypeOfSymbol(resolved(symbol)));
    }
  }
  return variables;
}

/** Why a page is wrong in its sentences and its tables, one line each. */
function slips(source: string): string[] {
  const text = outsideFences(source);
  const fences = [...source.matchAll(FENCE)].map(([fence]) => fence).join("\n");
  const variables = variablesOf(fences);
  const found: string[] = [];
  for (const [, code = ""] of text.matchAll(
    /(?<!\bno )`([A-Za-z]\w*(?:\??\.[A-Za-z]\w*)+)(?![\w./@*-])/g,
  )) {
    const path = code.replaceAll("?", "");
    // the name of a file or of a host, or what an example of the page writes: it is type-checked there
    if (/\.(?:[cm]?[jt]sx?|json|toml|sol|eth|md|com|org|rs|global)$/.test(path)) continue;
    if (new RegExp(`(?<!\\w)${escape(path)}(?!\\w)`).test(fences)) continue;
    const names = path.split(".");
    if (ELSEWHERE.has(names[0]!) || isForeign(names[0]!)) continue;
    const isWrong = names.some((name, index) => {
      const of = names[index - 1];
      return of !== undefined && !hasField(of, name) && variables.get(of)?.has(name) !== true;
    });
    if (isWrong) {
      found.push(`names \`${code}\`, which nothing public has`);
    }
  }
  for (const [, row = ""] of text.matchAll(/^\|.*\n(?: *\n)+(\|.*)\n(?!\| *:?-)/gm)) {
    found.push(`has a row of a table after an empty line: ${row.slice(0, 60)}`);
  }
  // `@ethect/core@0.1.0-alpha.6` pins a version, and says nothing of what was true in it
  for (const [said] of text.matchAll(
    /(?<![@\w.-])\d+\.\d+\.\d+-alpha\.\d+\b|\b(?:since|before|until|as of) (?:v?0\.\d+(?:\.\d+)?\b|this version\b)/gi,
  )) {
    found.push(`says what was true in a version, "${said}": that goes in a changeset`);
  }
  return found;
}

// --- the pages themselves --------------------------------------------------

const specifiers = new Set(opened.map(({ specifier }) => specifier));
/** The guides whose picture is a scene of their own, in place of a storyboard. */
const ownScenes: Readonly<Record<string, string>> = {
  "guides/caching": "CacheScene",
  "guides/contracts": "Portfolio",
};
const pendingTraces = new Set([...Object.keys(traces), ...Object.keys(ownScenes)]);
const importPath = new RegExp(
  `(?:${PACKAGES.map(escape).join("|")})(?:/[\\w-]+)*(?:\\.(?:json|css))?`,
  "g",
);
for (const file of await contentFiles(contentDir)) {
  const rel = relative(contentDir, file);
  const source = await readFile(file, "utf8");
  const slug = rel.replace(/(?:\/index)?\.mdx?$/, "");
  const sections = source.match(/^#{2,6} Under the hood$/gim) ?? [];
  const players = source.match(/^<(?:CacheScene|Portfolio|Trace) \/>$/gm) ?? [];
  if (sections.length || players.length) {
    const player = ownScenes[slug] ?? "Trace";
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
  for (const slip of slips(source)) fail(`${rel} ${slip}`);
  if (rel !== "index.mdx" && !inSidebar.has(file)) fail(`${rel} is not in the sidebar`);
  if (source.includes("STUB-PAGE")) fail(`${rel} is a placeholder`);
  // `node_modules/@ethect/core/AGENTS.md` is a file to read, which `check:packages` finds in the tarball
  for (const [path] of source.replace(/node_modules\/@ethect\/\S+/g, "").matchAll(importPath)) {
    if (path.endsWith("/package.json")) continue;
    // A page may name a path to say that it does not exist, on a line that says so.
    const line = source.split("\n").find((candidate) => candidate.includes(path)) ?? "";
    if (!specifiers.has(path) && !/does not (resolve|exist)/.test(line)) {
      fail(`${rel} names the import path ${path}, which no package exports`);
    }
  }
}

for (const slug of pendingTraces) fail(`${slug} has a storyboard but no matching section`);
summary.push(`${Object.keys(traces).length + Object.keys(ownScenes).length} execution scenes`);
console.log(
  [
    ...summary,
    `${moduleCount} modules (${contractCount} of them contracts), ${methods} methods, ${reExports} re-exported methods, ${subscriptions} subscription kinds`,
    `${named} definitions with every param named`,
    `${members} other exports (schemas, types, functions, classes)`,
    `${constants} values of an entry point (chains, apps of phones, components, languages, word lists)`,
    `places of their own: ${placed.title} page titles, ${placed.heading} headings, ${placed.cell} table cells, ${placed.link} links to one`,
    `${pages.length} pages in the sidebar`,
  ].join("\n"),
);
if (failures.length > 0) {
  console.error(`\n${failures.length} gap(s):\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("every public module, export and method is documented.");
