// Plain-Markdown rendition of a docs page, built from the entry's raw MDX body (not from the
// rendered HTML), so code fences, tables and link targets stay exactly as written. Served by
// `src/pages/[...slug].md.ts` and linked from every page (`<link rel="alternate">`, the "Copy
// page" and "View as Markdown" actions). `scripts/package-docs.ts` writes the same text in the
// packages: only where a link goes differs, and `Links` says it.
//
// MDX is reduced with a line-oriented pass rather than a full parser: code (fences and inline
// spans) is masked first so nothing inside it is ever rewritten, then ESM lines, JSX and asides
// are resolved on what is left. Any component this file has no rule for is stripped down to its
// text, so a page using a new component still exports.
//
// The components of the docs have rules of their own, so that nothing a page says is lost:
//   - `<Files>`: the wrapper goes, and every fence stays, with the title that names its file;
//   - `<Requests>`, `<Phase>`, `<Request>`: a list, one item per request, with who is asked,
//     the method, what for, how often, and what it ends with;
//   - `<Case>`: an item set in under the row it hangs from, with its condition, and what it
//     holds set in under it;
//   - a diagram: its caption, which states the whole mechanism (`diagrams/captions.ts`);
//   - the landing page: a `<Section>` is a `##` heading over what it holds, and a figure
//     (`<Anatomy />`, `<Runs />`, …) is the Markdown `landing/content.ts` writes for it.

import { captions } from "../components/diagrams/captions.ts";
import { ACTORS } from "../components/docs/actors.ts";
import { landingMarkdown } from "../components/landing/content.ts";
import { cacheMarkdown } from "../components/motion/cache.ts";
import { portfolioMarkdown } from "../components/motion/portfolio.ts";
import { traceMarkdown } from "../components/motion/trace.ts";

/** Path of a page's Markdown rendition: `rpc/eth/get-balance` → `/rpc/eth/get-balance.md`. */
export function markdownPath(entryId: string): string {
  return `/${entryId === "" ? "index" : entryId}.md`;
}

/** Whether an entry has a Markdown rendition (the 404 page does not). */
export function hasMarkdown(entryId: string): boolean {
  return entryId !== "404" && !entryId.endsWith("/404");
}

/**
 * Where a link of a page goes, given what the page writes: a path of the site, with its fragment,
 * such as `/guides/contracts/#variations`.
 */
export type Links = (path: string) => string;

/** Every link goes to the site at `origin`. */
export const linksTo = (origin: string): Links => {
  const base = origin.replace(/\/$/, "");
  return (path) => base + path;
};

interface HeroAction {
  text: string;
  link: string;
}

export interface PageSource {
  id: string;
  body: string | undefined;
  title: string;
  description?: string | undefined;
  hero?: { tagline?: string | undefined; actions?: HeroAction[] | undefined } | undefined;
}

// Placeholders for masked code. NUL cannot appear in MDX source, so they never collide.
const MASK = "\u0000";
const FENCE_TOKEN = new RegExp(`${MASK}F(\\d+)${MASK}`);
const CODE_TOKEN = new RegExp(`${MASK}C(\\d+)${MASK}`, "g");

const ASIDE_LABEL: Record<string, string> = {
  note: "Note",
  tip: "Tip",
  caution: "Caution",
  danger: "Danger",
};

/** The head of the list item of a `<Request>`: who is asked, then the method if there is one. */
function requestHead(attrs: Record<string, string>): string {
  const to = attrs.to ?? "";
  const who = attrs.label ?? (Object.hasOwn(ACTORS, to) ? ACTORS[to as keyof typeof ACTORS] : to);
  return `- **${who}**${attrs.method ? ` \`${attrs.method}\`` : ""}`;
}

/** What a row or a case ends with: ` → what it gives`, ` → fails: the failure`. */
function outcome(attrs: Record<string, string>): string {
  const gives = attrs.gives ? ` → ${attrs.gives}` : "";
  return attrs.fails ? `${gives} → fails: ${attrs.fails}` : gives;
}

/** A `<Request>` as one list item: its head, what it is for, how often, what it ends with. */
function requestItem(attrs: Record<string, string>, text: string): string {
  const said = [text, attrs.repeat ?? ""].filter((part) => part !== "").join(", ");
  return `${requestHead(attrs)}${said === "" ? "" : `: ${said}`}${outcome(attrs)}`;
}

/** How far a `<Case>` is set in from the rows around it, and its content from itself. */
const CASE_INDENT = "  ";

const isDiagram = (name: string): name is keyof typeof captions => Object.hasOwn(captions, name);

/**
 * A figure of the landing page, on a line of its own (`<Runs />`), becomes the Markdown
 * `landing/content.ts` writes for it. This runs first, so its code is masked like the page's own.
 */
function expandFigures(lines: string[], slug: string): string[] {
  return lines.flatMap((line) => {
    if (line.trim() === "<CacheScene />") return cacheMarkdown();
    if (line.trim() === "<Trace />") return traceMarkdown(slug);
    if (line.trim() === "<Portfolio />") return portfolioMarkdown();
    const tag = /^(\s*)<([A-Z]\w*)\s*\/>\s*$/.exec(line);
    const figure =
      tag && Object.hasOwn(landingMarkdown, tag[2] ?? "")
        ? landingMarkdown[tag[2] ?? ""]
        : undefined;
    if (!tag || !figure) return [line];
    const pad = tag[1] ?? "";
    return ["", ...figure().map((text) => (text === "" ? "" : pad + text)), ""];
  });
}

const indentOf = (line: string) => line.length - line.trimStart().length;
const isBlank = (line: string) => line.trim() === "";

/** A masked fenced block: its lines, de-indented to the opening fence. */
type Fence = string[];

/** Keeps the language and an explicit title; drops presentation-only meta (`{5}`, `collapse=`). */
function cleanFenceInfo(info: string): string {
  const lang = /^[^\s{]+/.exec(info.trim())?.[0] ?? "";
  const title = /\btitle=("[^"]*"|'[^']*')/.exec(info)?.[0];
  return [lang, title].filter(Boolean).join(" ");
}

/** Replaces every fenced block with a one-line token (at the fence's indent). */
function maskFences(lines: string[], fences: Fence[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(lines[i] ?? "");
    if (!open) {
      out.push(lines[i] ?? "");
      continue;
    }
    const [, indent = "", marker = "", info = ""] = open;
    const close = new RegExp(`^\\s*${marker[0]}{${marker.length},}\\s*$`);
    const block = [`${marker}${cleanFenceInfo(info)}`];
    i++;
    while (i < lines.length && !close.test(lines[i] ?? "")) {
      const line = lines[i] ?? "";
      block.push(line.slice(Math.min(indent.length, indentOf(line))));
      i++;
    }
    block.push(marker);
    out.push(`${indent}${MASK}F${fences.length}${MASK}`);
    fences.push(block);
  }
  return out;
}

/** Masks inline code spans; a span never crosses a blank line. */
function maskInlineCode(text: string, spans: string[]): string {
  return text.replace(/(`+)(?:(?!\n[ \t]*\n)[\s\S])*?\1(?!`)/g, (span) => {
    spans.push(span);
    return `${MASK}C${spans.length - 1}${MASK}`;
  });
}

/**
 * MDX ESM: an `import` or an `export` that opens a block runs until the next blank line. In the
 * middle of a paragraph it is a word like another.
 */
function dropEsm(lines: string[]): string[] {
  const out: string[] = [];
  let inEsm = false;
  let opens = true;
  for (const line of lines) {
    if (opens && /^(import|export)\s/.test(line)) inEsm = true;
    opens = isBlank(line);
    if (opens) inEsm = false;
    if (!inEsm) out.push(line);
  }
  return out;
}

interface Tag {
  name: string;
  attrs: Record<string, string>;
  closing: boolean;
  selfClosing: boolean;
  /** Index just past the tag's `>`. */
  end: number;
}

/** Reads the component tag starting at `text[start] === '<'`; quotes and `{…}` may hold `>`. */
function readTag(text: string, start: number): Tag | undefined {
  const head = /^<(\/?)([A-Z][\w.]*)/.exec(text.slice(start, start + 80));
  if (!head) return undefined;
  const name = head[2] ?? "";
  const attrs: Record<string, string> = {};
  let i = start + head[0].length;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ">")
      return { name, attrs, closing: head[1] === "/", selfClosing: false, end: i + 1 };
    if (ch === "/" && text[i + 1] === ">") {
      return { name, attrs, closing: false, selfClosing: true, end: i + 2 };
    }
    // A string-valued or bare attribute. `name={expr}` falls through to the brace skip below.
    const attr = /^([\w:-]+)(?:=(?:"([^"]*)"|'([^']*)'))?/.exec(text.slice(i));
    if (attr && text[i + attr[0].length] !== "=") {
      attrs[attr[1] ?? ""] = attr[2] ?? attr[3] ?? "";
      i += attr[0].length;
      continue;
    }
    if (ch === "{") {
      let depth = 0;
      for (; i < text.length; i++) {
        if (text[i] === "{") depth++;
        else if (text[i] === "}" && --depth === 0) break;
      }
    }
    i++;
  }
  return undefined;
}

/** Joins a component tag written over several lines into one line. */
function joinMultilineTags(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const lt = line.search(/<\/?[A-Z]/);
    let joined = line;
    if (lt !== -1 && lt === indentOf(line) && !readTag(line, lt)) {
      // Bounded lookahead: an unterminated `<` must not swallow the rest of the page.
      for (let extra = 1; extra <= 40 && i + extra < lines.length; extra++) {
        joined = `${joined} ${(lines[i + extra] ?? "").trim()}`;
        if (readTag(joined, lt)) {
          i += extra;
          break;
        }
        if (extra === 40 || i + extra === lines.length - 1) joined = line;
      }
    }
    out.push(joined);
  }
  return out;
}

type Node = string | Container;

interface Container {
  kind: "jsx" | "aside";
  name: string;
  attrs: Record<string, string>;
  indent: number;
  children: Node[];
}

const ASIDE_OPEN = /^\s*:::(note|tip|caution|danger)(?:\[(.*)\])?\s*$/;
const ASIDE_CLOSE = /^\s*:::\s*$/;

/** The tag on a line that holds nothing else, if any. */
function soleTag(line: string): Tag | undefined {
  const trimmed = line.trim();
  if (!/^<\/?[A-Z]/.test(trimmed)) return undefined;
  const tag = readTag(trimmed, 0);
  return tag && tag.end === trimmed.length ? tag : undefined;
}

/** `<Case when="…">what it says</Case>` on one line: its attributes, and what it says. */
function oneLineCase(line: string): { attrs: Record<string, string>; text: string } | undefined {
  const trimmed = line.trim();
  const close = "</Case>";
  if (!trimmed.startsWith("<Case") || !trimmed.endsWith(close)) return undefined;
  const tag = readTag(trimmed, 0);
  if (!tag || tag.name !== "Case" || tag.closing || tag.selfClosing) return undefined;
  return { attrs: tag.attrs, text: trimmed.slice(tag.end, -close.length).trim() };
}

/** Groups lines into block containers: component tags alone on a line, and `:::` asides. */
function parseBlocks(lines: string[]): Node[] {
  const root: Container = { kind: "jsx", name: "", attrs: {}, indent: 0, children: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1] ?? root;
  const open = (node: Container, hasChildren: boolean) => {
    top().children.push(node);
    if (hasChildren) stack.push(node);
  };
  for (const line of lines) {
    const indent = indentOf(line);
    const aside = ASIDE_OPEN.exec(line);
    if (aside) {
      const attrs = { title: aside[2] ?? "" };
      open({ kind: "aside", name: aside[1] ?? "note", attrs, indent, children: [] }, true);
      continue;
    }
    if (ASIDE_CLOSE.test(line) && top().kind === "aside") {
      stack.pop();
      continue;
    }
    const tag = soleTag(line);
    const said = tag ? undefined : oneLineCase(line);
    if (said) {
      const text = " ".repeat(indent) + said.text;
      open({ kind: "jsx", name: "Case", attrs: said.attrs, indent, children: [text] }, false);
    } else if (!tag) {
      top().children.push(line);
    } else if (tag.closing) {
      // A stray closing tag is dropped: it only pops when it matches an open container.
      const at = stack.findLastIndex((c) => c.kind === "jsx" && c.name === tag.name);
      if (at > 0) stack.length = at;
    } else {
      open(
        { kind: "jsx", name: tag.name, attrs: tag.attrs, indent, children: [] },
        !tag.selfClosing,
      );
    }
  }
  return root.children;
}

/** Moves a block so its least-indented line sits at `indent`, keeping relative indentation. */
function reindent(lines: string[], indent: number): string[] {
  const current = Math.min(...lines.filter((l) => !isBlank(l)).map(indentOf));
  if (!Number.isFinite(current)) return lines;
  const pad = " ".repeat(indent);
  return lines.map((line) => (isBlank(line) ? "" : pad + line.slice(current)));
}

function trimBlankEdges(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && isBlank(lines[start] ?? "")) start++;
  while (end > start && isBlank(lines[end - 1] ?? "")) end--;
  return lines.slice(start, end);
}

function renderNodes(nodes: Node[], fences: Fence[]): string[] {
  return nodes.flatMap((node) =>
    typeof node === "string" ? [node] : renderContainer(node, fences),
  );
}

function renderContainer(node: Container, fences: Fence[]): string[] {
  const pad = " ".repeat(node.indent);
  // Children are pulled back to the container's own indent: MDX authors indent a component's
  // content for readability, and four spaces of it would turn prose into a code block.
  const body = reindent(renderNodes(node.children, fences), node.indent);

  if (node.kind === "aside") {
    const label = ASIDE_LABEL[node.name] ?? "Note";
    const title = node.attrs.title ? `${label}: ${node.attrs.title}` : label;
    const quoted = trimBlankEdges(body).map((line) => {
      const text = line.slice(Math.min(node.indent, indentOf(line)));
      return text === "" ? `${pad}>` : `${pad}> ${text}`;
    });
    return ["", `${pad}> **${title}**`, `${pad}>`, ...quoted, ""];
  }

  const { name, attrs } = node;

  switch (name) {
    case "TabItem": {
      // A fence that carries its own title already names the tab.
      const titled = body.some((line) => {
        const token = FENCE_TOKEN.exec(line);
        return token !== null && /\btitle=/.test(fences[Number(token[1])]?.[0] ?? "");
      });
      const label = attrs.label && !titled ? [`${pad}**${attrs.label}**`, ""] : [];
      return ["", ...label, ...body, ""];
    }
    case "Card":
      return attrs.title ? ["", `${pad}**${attrs.title}**`, "", ...body, ""] : body;
    case "LinkCard": {
      const link = `[${attrs.title ?? attrs.href ?? ""}](${attrs.href ?? ""})`;
      return [`${pad}- ${link}${attrs.description ? `: ${attrs.description}` : ""}`];
    }
    case "LinkButton":
      return [`${pad}[${body.join(" ").trim()}](${attrs.href ?? ""})`];
    case "Aside": {
      const type = attrs.type && Object.hasOwn(ASIDE_LABEL, attrs.type) ? attrs.type : "note";
      return renderContainer({ ...node, kind: "aside", name: type }, fences);
    }
    case "Badge":
      return attrs.text ? [pad + attrs.text] : [];
    case "Requests":
      return ["", ...body, ""];
    case "Phase":
      return ["", `${pad}**${attrs.when ?? ""}**`, "", ...body, ""];
    case "Request":
      // Written over several lines, or with nothing between its tags.
      return [pad + requestItem(attrs, body.join(" ").replace(/\s+/g, " ").trim())];
    case "Case": {
      // An item under the row before it. What it holds is either what it says, on its line,
      // or rows and cases, which are items under it. What it ends with comes last, as on the
      // page.
      const held = trimBlankEdges(body);
      const when = attrs.when ?? "";
      const colon = /[?:.]$/.test(when) ? "" : ":";
      const head = `${pad}${CASE_INDENT}- ${when}`;
      // A row is a tag still to resolve, or an item already written.
      if (held.every((line) => !/^\s*(<[A-Z]|- )/.test(line))) {
        const text = held.map((line) => line.trim()).join(" ");
        return [`${head}${text === "" ? "" : `${colon} ${text}`}${outcome(attrs)}`];
      }
      const end = outcome(attrs).replace(/^ /, "");
      const inner = CASE_INDENT.repeat(2);
      return [
        `${head}${colon}`,
        ...held.map((line) => (isBlank(line) ? "" : inner + line)),
        ...(end === "" ? [] : [`${pad}${inner}- ${end}`]),
      ];
    }
    case "Section":
      return ["", `${pad}## ${attrs.title ?? ""}`, "", ...body, ""];
    default: {
      // A diagram is its caption: the drawing has no text of its own.
      if (isDiagram(name)) return ["", pad + captions[name], ""];
      // Tabs, Files, Steps, CardGrid and anything unknown: the wrapper goes, its content stays.
      return body;
    }
  }
}

/** Component tags left inside a line of prose: resolved in place, or stripped to their text. */
function resolveInlineTags(text: string): string {
  let out = "";
  let i = 0;
  const hrefs: string[] = [];
  const endings: string[] = [];
  for (;;) {
    const lt = text.indexOf("<", i);
    if (lt === -1) break;
    const tag = /^<\/?[A-Z]/.test(text.slice(lt, lt + 3)) ? readTag(text, lt) : undefined;
    if (!tag) {
      out += text.slice(i, lt + 1);
      i = lt + 1;
      continue;
    }
    out += text.slice(i, lt);
    i = tag.end;
    if (tag.name === "Badge") out += tag.attrs.text ?? "";
    else if (tag.name === "Request") {
      // A request on one line: its head where it opens. How often it is sent and what it ends
      // with come where it closes.
      if (tag.closing) out += endings.pop() ?? "";
      else {
        out += `${requestHead(tag.attrs)}: `;
        endings.push((tag.attrs.repeat ? `, ${tag.attrs.repeat}` : "") + outcome(tag.attrs));
      }
    } else if (isDiagram(tag.name)) out += captions[tag.name];
    else if (tag.name === "LinkButton" || tag.name === "LinkCard") {
      if (tag.selfClosing) out += `[${tag.attrs.title ?? ""}](${tag.attrs.href ?? ""})`;
      else if (tag.closing) out += `](${hrefs.pop() ?? ""})`;
      else {
        hrefs.push(tag.attrs.href ?? "");
        out += "[";
      }
    }
    // Any other component: the tag goes, the text between its tags stays.
  }
  return out + text.slice(i);
}

/** Converts an MDX body to Markdown. Site-internal links go where `links` says. */
export function mdxToMarkdown(body: string, links: Links, slug: string): string {
  const fences: Fence[] = [];
  const spans: string[] = [];

  let lines = maskFences(expandFigures(body.replace(/\r\n?/g, "\n").split("\n"), slug), fences);
  lines = dropEsm(lines);
  let text = maskInlineCode(lines.join("\n"), spans);
  // MDX comments, and the `{' '}` spacer editors insert between inline elements.
  text = text
    .replace(/[ \t]*\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "")
    .replace(/^<\/?details>$/gm, "")
    .replace(/^<summary>(.+)<\/summary>$/gm, "**$1**")
    .replace(/\{\s*(['"])\s*\1\s*\}/g, " ");

  lines = renderNodes(parseBlocks(joinMultilineTags(text.split("\n"))), fences);
  text = resolveInlineTags(lines.join("\n"));

  // Site-internal links: Markdown targets, reference definitions and leftover HTML attributes.
  text = text
    .replace(/(\]\()(\/(?!\/)[^)\s]*)/g, (_, open: string, path: string) => open + links(path))
    .replace(
      /^(\s*\[[^\]]+\]:\s*)(\/(?!\/)\S*)/gm,
      (_, name: string, path: string) => name + links(path),
    )
    .replace(
      /\b((?:href|src)=(["']))(\/(?!\/).*?)(?=\2)/g,
      (_, open: string, _quote: string, path: string) => open + links(path),
    );

  // Blank runs are collapsed while fences are still masked, so code keeps its own blank lines.
  text = text
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    // `\{` is how MDX writes a brace in prose.
    .replace(/\\([{}])/g, "$1")
    .replace(CODE_TOKEN, (_, n: string) => spans[Number(n)] ?? "");

  const out: string[] = [];
  for (const line of text.split("\n")) {
    const token = FENCE_TOKEN.exec(line);
    if (!token) {
      out.push(line);
      continue;
    }
    // Everything before the token (indentation, a blockquote marker) prefixes each fence line.
    const prefix = line.slice(0, token.index);
    for (const fenceLine of fences[Number(token[1])] ?? [])
      out.push((prefix + fenceLine).trimEnd());
  }
  return out.join("\n");
}

const stripHtml = (html: string) => html.replace(/<[^>]+>/g, "");
const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** The whole Markdown document for a page: title, description, then the converted body. */
export function pageToMarkdown(page: PageSource, links: Links): string {
  const target = (link: string) => (link.startsWith("/") ? links(link) : link);
  const body = mdxToMarkdown(page.body ?? "", links, page.id);
  const parts = [`# ${page.title}`];

  // Most pages open with their description, give or take what a description cannot hold: code
  // spans, links, and the colon that YAML front matter makes awkward (a description writes
  // "The three errors. RpcError …" where the page writes "The three errors: `RpcError` …"). It
  // is not repeated then. Two texts open alike when their first words are the same, whatever
  // the punctuation between them.
  const OPENING_WORDS = 8;
  const openingOf = (text: string) =>
    squash(text)
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word !== "")
      .slice(0, OPENING_WORDS)
      .join(" ");
  const firstParagraph = body.split(/\n\s*\n/, 1)[0] ?? "";
  const description = squash(page.description ?? "");
  if (description !== "" && openingOf(firstParagraph) !== openingOf(description)) {
    parts.push(description);
  }

  if (page.hero?.tagline) parts.push(squash(stripHtml(page.hero.tagline)));
  if (page.hero?.actions?.length) {
    parts.push(page.hero.actions.map((a) => `- [${a.text}](${target(a.link)})`).join("\n"));
  }

  if (body) parts.push(body);
  return `${parts.join("\n\n")}\n`;
}
