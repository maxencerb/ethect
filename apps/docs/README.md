# ethect documentation site

The user documentation of `@ethect/core`: an [Astro Starlight](https://starlight.astro.build)
site with a custom theme. Every code example is typechecked against the built library, and a
coverage check fails when a public module or method has no page.

## Structure

The site follows the package, which has one entry point per part of the library.

| Part of the site                       | URL prefix                                    | Documents                                            |
| -------------------------------------- | --------------------------------------------- | ---------------------------------------------------- |
| Introduction, Guides, Concepts         | `/getting-started/`, `/guides/`, `/concepts/` | what applies whichever API a program calls           |
| Transport, Errors, Primitives, Testing | `/reference/`                                 | `@ethect/core` and `@ethect/core/testing`            |
| JSON-RPC                               | `/rpc/`                                       | `@ethect/core/rpc`, the low-level layer, and only it |

- **The low-level layer is one bounded section.** Its guides (`/rpc/guides/`), its definitions,
  its namespaces and its wire types are all under `/rpc/`, in one sidebar group.
- **A main API gets a section of its own.** When transactions, contract reads or accounts
  exist, each is a new sidebar group with its own URL prefix (`/transactions/`, `/contracts/`),
  placed after Concepts. Nothing that exists has to move.
- **A general page may call the low-level layer in its examples**, as long as its subject is
  general: connecting, handling errors, testing.
- **No placeholder pages.** A section appears when its API does. The landing page, Why ethect
  and the JSON-RPC overview say what exists today.

## Commands

From the repository root, the library must be built before the gates run:

```bash
vp install
vp run -r build                          # builds @ethect/core, then this site
```

From `apps/docs`:

```bash
bun run dev                              # the site, with reload
bun run check:snippets                   # typechecks every ts fence
bun run check:snippets guides/errors     # only the pages whose path contains a filter
bun run check:coverage                   # every export of the entry points has a page
bun run build                            # the full gate: MDX, every internal link and anchor
bun run typecheck                        # astro check, on the components and scripts
```

The same scripts run through Vite+ from the root: `vp run @ethect/docs#check:snippets`.
`vp run ready` at the root runs them after the tests and the builds.

- **Run the full build before pushing.** The snippet gate does not render MDX or check links.
  The build fails on a link to a page or a heading that does not exist.
- **The build prints no warning.** Keep it that way.

## Where things are

| Path                        | What                                                                                         |
| --------------------------- | -------------------------------------------------------------------------------------------- |
| `site.mjs`                  | the site URL, the repository and npm links, the title and description: change them here only |
| `sidebar.mjs`               | the sidebar tree: a new page must be added here. Its header says where a new section goes    |
| `src/content/docs/**`       | the pages: `getting-started/`, `guides/`, `concepts/`, `reference/`, `rpc/`                  |
| `src/styles/tokens.css`     | design tokens (`--ethect-*`), dark by default, light under `data-theme="light"`              |
| `src/styles/theme.css`      | maps the tokens onto Starlight's `--sl-*` variables and restyles its chrome                  |
| `src/components/*.astro`    | Starlight overrides (header, sidebar, page title, right column, hero), listed in the config  |
| `src/pages/[...slug].md.ts` | serves every page as Markdown at `<path>.md` (the conversion is `src/lib/page-markdown.ts`)  |
| `src/pages/llms*.txt.ts`    | `/llms.txt`, `/llms-full.txt` and `/llms-small.txt`, assembled from that Markdown            |
| `src/pages/404.astro`       | the 404 page (Starlight's built-in one is disabled)                                          |
| `scripts/check-snippets.ts` | the snippet gate                                                                             |
| `scripts/check-coverage.ts` | the coverage gate: the entry points and their exports are read from the built package        |
| `scripts/pending.json`      | the exports that are still stubs, which the coverage gate does not ask a page for yet        |
| `wrangler.jsonc`            | the Cloudflare Workers static-assets deployment (`bun run deploy`); no route is declared yet |

The hero carries no artwork and the wordmark is text: the project has no logo yet.
`src/components/Hero.astro` has an empty `.backdrop` layer where a drawing would go.

## Writing style

The site reads like [viem.sh](https://viem.sh): a reader scans a page and finds an example for
what they need. Open the nearest existing page next to yours and match it.

- **Short paragraphs.** One or two sentences. A third sentence is a new paragraph, a bullet or
  a table row.
- **Example first.** Show the code, then say what it does in a sentence.
- **Tables for enumerations.** Fields, options, reasons, and "situation, what to do".
- **Bullets with a bold lead-in** for rules: `- **No timeout.** No transport gives up …`.
- **A guide links, a reference lists.** A guide explains how to think about one topic and links
  to the reference for parameters and tables.
- **Plain words.** No selling, no filler, and plain punctuation: colons and full stops, never
  an em dash.
- **One name per thing.** A _method_ is a function such as `Eth.getBalance`, and its _wire
  name_ is `eth_getBalance`. A _transport_ carries calls. A _node_ or a _wallet_ answers. A
  _provider_ is the EIP-1193 object only.
- **Callouts are rare.** `:::caution` for a trap that gives a wrong result or sends twice.
- **Only confirmed behaviour and measured numbers.** State what the code, a test or a run
  shows. The bundle sizes on the Installation page say how they were measured.
- **Nothing that is not built.** An export listed in `scripts/pending.json` is a stub: the
  overview of its module names it, in one line, and no page documents it further. Its page is
  written with it, by whoever builds it, and its name leaves the list then.
- **Imports follow the entry points.** The modules of the library, `Address`, `Hex`, `Hash`,
  `Quantity`, `Transport`, `Eip1193` and the errors come from `@ethect/core`. `Ens` comes from
  `@ethect/core/ens`. The namespaces, the wire types, `Method` and `Subscription` come from
  `@ethect/core/rpc`. The gates refuse anything else.
- **Guides and concept pages end with `## Next steps`.**

## Page shapes

- **Function page** (`rpc/eth/get-balance.mdx`): a lead sentence, `## Usage` (the smallest
  complete example with its transport, then scenario subsections), `## Returns`,
  `## Parameters` (one `###` each: type, a sentence, an example with the line marked), then
  optional `## Behavior` and `## Errors`, and `## JSON-RPC method`. The title is the method as
  called: `Eth.getBalance`.
- **Family page** (`rpc/eth/fees.mdx`): a summary table, then one `##` per method named
  exactly as the export, each with an example and its JSON-RPC name, parameters and result.
- **Type page** (`rpc/types/block.mdx`): what the type is, `## Schemas` listing every
  export of the module, the fields with their decoded types, `## Behavior`. The title is the
  module name.
- **Namespace overview** (`rpc/eth/index.mdx`): one table per group, linking every
  method.
- **Guide** (`guides/errors.mdx`): one topic in a handful of "one sentence, one example"
  sections.

Frontmatter is `title` and a single-line `description`, the page's first sentence. Quote it
when it contains `: `.

## Code fences

Every ` ```ts ` fence must typecheck on its own against the built library.

- `{5}` or `{5-7}` marks focus lines: the rest of the block is dimmed until hovered.
- `collapse={1-8}` folds boilerplate behind a toggle.
- Code lines stay within 88 columns.
- A fence titled with a file name (`title="program.ts"`) can be imported by the other fences
  of the same page (`import { program } from "./program"`).
- ` ```ts nocheck ` is only for a fence that imports something this app cannot resolve. To
  show code that must not compile, mark the line with `// @ts-expect-error`.
- ` ```txt ` holds what a terminal prints, copied from a real run.
- `{` starts an expression in MDX prose: keep braces inside a code span or a fence.

## Stack notes

- **TypeScript.** `astro check` does not support TypeScript 7.0, so this app's `typescript` is
  version 6. The snippet gate runs TypeScript 7 through the `typescript-7` alias, the compiler
  the library itself is checked with.
- **`satteri`** is a direct dependency on purpose: see the comment in `astro.config.mjs`.
- **`viem`** is a dev dependency so that the pages comparing the two libraries are typechecked.
- **Lint and format.** The root config ignores this app for linting, and its
  `src/content/**` for formatting.
