# ethect documentation site

The user documentation of `@ethect/core`: an [Astro Starlight](https://starlight.astro.build)
site with a custom theme. Every code example is typechecked against the built library, and a
coverage check fails when a public module or method has no page.

## Structure

The site follows the package, which has one entry point per part of the library.

| Part of the sidebar                                                                                              | URL prefix                                    | Documents                                                                   |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------- |
| Introduction, Guides, Concepts                                                                                   | `/getting-started/`, `/guides/`, `/concepts/` | what a newcomer reads first, and one guide per thing a reader wants to do   |
| **Reference**: Contracts, Reading and sending, Wallets and signing, Nodes and chains, Values and errors, Testing | `/reference/`                                 | `@ethect/core`, with `Ens` of `@ethect/core/ens` and `@ethect/core/testing` |
| **JSON-RPC**: Using the layer, Namespaces, Definitions, Wire types                                               | `/rpc/`                                       | `@ethect/core/rpc`, the low-level layer, and only it                        |

- **The sidebar is in three parts**, in the order a reader needs them. `Reference` and
  `JSON-RPC` start under a separator that names the entry point they document.
- **A section of the reference is what a program does**, and a row of it is a module: a plain
  name with the name of the API as its badge, `Functions` + `Fn`. The badge is what is typed.
- **A module is one row.** A module of one page is a link. A module of several is a group that
  starts with its overview, and a page added to a module goes inside its group. Nothing that
  exists has to move.
- **The low-level layer is one bounded part.** Its guides (`/rpc/guides/`), its namespaces,
  its definitions and its wire types are all under `/rpc/`, after the last separator.
- **The guides are in four groups**: Start here, Effect and transports, In a browser, Scripts
  and bots. The header of `sidebar.mjs` says where a new page goes.
- **A general page may call the low-level layer in its examples**, as long as its subject is
  general: connecting, handling errors, testing.
- **No placeholder pages.** A page appears when its export does. The landing page, Why ethect
  and the JSON-RPC overview say what the library holds, and what it does not have.

## Commands

From the repository root, the library must be built before the gates run:

```bash
vp install
vp run -r build                          # builds @ethect/core, then this site
```

From `apps/docs`:

```bash
bun run dev                              # the site, with reload
bun run check:snippets                   # typechecks every ts and tsx fence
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
| `sidebar.mjs`               | the sidebar tree, in parts: a new page must be added here. Its header says where it goes     |
| `src/content/docs/**`       | the pages: `getting-started/`, `guides/`, `concepts/`, `reference/`, `rpc/`                  |
| `src/styles/tokens.css`     | design tokens (`--ethect-*`), dark by default, light under `data-theme="light"`              |
| `src/styles/theme.css`      | maps the tokens onto Starlight's `--sl-*` variables and restyles its chrome                  |
| `src/components/*.astro`    | Starlight overrides (header, sidebar, page title, right column, hero), listed in the config  |
| `src/components/docs.ts`    | what a page imports: `Files`, `Requests`, `Phase`, `Request` and the diagrams                |
| `src/components/docs/`      | the components a page writes: files as tabs, and the list of requests                        |
| `src/components/diagrams/`  | one component per diagram, the frame they share, and `captions.ts`                           |
| `src/pages/[...slug].md.ts` | serves every page as Markdown at `<path>.md` (the conversion is `src/lib/page-markdown.ts`)  |
| `src/pages/llms*.txt.ts`    | `/llms.txt`, `/llms-full.txt` and `/llms-small.txt`, assembled from that Markdown            |
| `src/pages/404.astro`       | the 404 page (Starlight's built-in one is disabled)                                          |
| `scripts/check-snippets.ts` | the snippet gate                                                                             |
| `scripts/check-coverage.ts` | the coverage gate: the entry points and their exports are read from the built package        |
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
- **Nothing that is not built.** Every export of the package is built, and the coverage gate
  fails when one is named on no page of its module. A page never documents what is planned.
- **Imports follow the entry points.** The modules of the library, `Address`, `Hex`, `Hash`,
  `Quantity`, `Transport`, `Eip1193` and the errors come from `@ethect/core`. `Ens` comes from
  `@ethect/core/ens`. The namespaces, the wire types, `Method` and `Subscription` come from
  `@ethect/core/rpc`. The test tools come from `@ethect/core/testing`. The gates refuse
  anything else.
- **Secrets are never written.** A private key is read with `Config.Redacted("PRIVATE_KEY")`,
  and so is a URL with a key in it. No example holds one, not even a fake one.
- **A guide ends with `## Under the hood`**: what is sent, in order, as a
  [list of requests](#the-requests-under-the-hood), with links to the reference pages. The
  three older guides (`effect-essentials`, `transports`, `custom-transports`) and the concept
  pages end with `## Next steps`.

## Page shapes

- **Function page** (`rpc/eth/get-balance.mdx`): a lead sentence, `## Usage` (the smallest
  complete example with its transport, then scenario subsections), `## Returns`,
  `## Parameters` (one `###` each: type, a sentence, an example with the line marked), then
  optional `## Behavior` and `## Errors`, and `## JSON-RPC method`. The title is the method as
  called: `Eth.getBalance`.
- **Function page of a main API** (`reference/tx/send.mdx`): the same, ending with
  `## Under the hood` in place of `## JSON-RPC method`: which service is asked, and which
  requests are sent, in order. Functions that are small variations of each other share a page,
  one heading each.
- **Module overview** (`reference/tx/index.mdx`): what the module is for, its smallest
  complete example, a table of every export linked to its page or heading, then one short
  section per idea a reader needs before the pages. Its title is plain words, then the name of
  the module in parentheses: `Transactions (Tx)`. A tab or a search result then says what the
  page is about, and the coverage gate finds the module by the name in parentheses.
- **Family page** (`rpc/eth/fees.mdx`): a summary table, then one `##` per method named
  exactly as the export, each with an example and its JSON-RPC name, parameters and result.
- **Type page** (`rpc/types/block.mdx`): what the type is, `## Schemas` listing every
  export of the module, the fields with their decoded types, `## Behavior`. The title is the
  module name.
- **Namespace overview** (`rpc/eth/index.mdx`): one table per group, linking every
  method.
- **Guide** (`guides/contracts.mdx`): one thing a reader wants to do. It opens with the
  finished code, forty lines at most, then explains it piece by piece. At most five headings
  and two hundred lines, the last heading being `## Under the hood`. Its main example runs in
  a test of the package, `packages/core/test/guides/<slug>.anvil.test.ts`. When the finished
  code is several files, they are [one block with a tab per file](#files-as-tabs).

Frontmatter is `title` and a single-line `description`, the page's first sentence. Quote it
when it contains `: `.

## Code fences

Every ` ```ts ` and ` ```tsx ` fence must typecheck on its own against the built library, with
the options of a strict project: `strict` and `noUncheckedIndexedAccess`.

- `{5}` or `{5-7}` marks focus lines: the rest of the block is dimmed until hovered.
- `collapse={1-8}` folds boilerplate behind a toggle.
- Code lines fit 88 columns where they can, so that a block does not scroll at the width of
  the site. Nothing checks it: of the 12,600 code lines of the site, 234 are longer, and
  23 of those are longer than 100 columns, the width the repository formats its code at.
- A ` ```tsx ` fence is a `.tsx` module, compiled against `@types/react`. Nothing is rendered.
- A fence titled with a file name (`title="program.ts"`) can be imported by the other fences
  of the same page (`import { program } from "./program"`).
- A fence can use a titled file that another page shows, by naming it in its meta:
  `uses="guides/wallet-selection/ethect.tsx"`. The file is shown once, and the guides that
  follow import it.
- ` ```ts nocheck ` is only for a fence that imports something this app cannot resolve. To
  show code that must not compile, mark the line with `// @ts-expect-error`.
- ` ```txt ` holds what a terminal prints, copied from a real run.
- `{` starts an expression in MDX prose: keep braces inside a code span or a fence.

## Components

A page that uses one imports it on the line after its frontmatter, followed by an empty line:

```text
import { Files, Request, Requests } from '~/components/docs';
```

No script is loaded for any of them. The Markdown outputs (`<path>.md`, `llms-full.txt`) are
written by `src/lib/page-markdown.ts`, which knows each one: a new component needs a rule
there, or its tag is dropped and its text is kept.

### Files as tabs

The files of one example are one block, with a tab per file. The tab is the title of the fence.

````text
<Files>
```ts title="deposits.ts"
export const deposits = 1;
```
```ts title="main.ts"
import { deposits } from "./deposits";
```
</Files>
````

- **The first file is the one the page is about.** The files it imports and the file that
  runs it come after.
- **Only the files of one example.** A file that has a section of its own stays in that
  section, and a file per numbered step stays in its step.
- **Every fence has a title.** The build fails on one that has none.
- **The gates read the fences as they are written**: titles, `uses=`, focus lines. In
  Markdown the tags are dropped and every file is there, with its name.

### The requests, under the hood

One row per request, in the order they are sent. Each row says who is asked.

```text
<Requests>
  <Phase when="a click, `Tx.submit`">
    <Request to="wallet" method="eth_chainId">which chain the wallet is on</Request>
    <Request to="wallet" method="eth_sendTransaction">the prompt, then a hash</Request>
  </Phase>
  <Request to="node" method="eth_getTransactionReceipt" repeat="at each new block">until it is in a block</Request>
  <Request to="program">nothing is sent: the hash is plain data</Request>
</Requests>
```

| Tag       | Prop     | Is                                                                                                                                   |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `Request` | `to`     | who is asked: `node` (your node), `wallet` (the wallet), `program` (no request: something your program does), `other` with a `label` |
|           | `method` | the wire name, with its parameters when they matter                                                                                  |
|           | `repeat` | when the request is sent again: `at each new block`                                                                                  |
|           | the text | what the request is for. A row is one line of source                                                                                 |
| `Phase`   | `when`   | what starts the requests it holds. Backticks make code                                                                               |

The colours and the marks are the ones of the diagrams: blue and square for your node, sand
and round for the wallet. In Markdown a row is ``- **your node** `eth_call`: what for``.

### Diagrams

A diagram is a component of `src/components/diagrams/`, drawn with HTML and CSS inside
`DiagramFrame.astro`: no image, no library, no script, nothing that moves. A page writes its
tag on a line of its own, `<SendPlan />`.

- **A diagram shows a mechanism**: what is merged, what is replaced, who waits for whom. A
  short list stays a list.
- **The caption is in `captions.ts`**, one sentence or two that say the same as the drawing.
  It is the `figcaption`, the label a screen reader reads in place of the stage, and what the
  Markdown outputs print.
- **Both themes and a phone's width.** Colours are tokens, and a drawing that is wide stacks
  under a container query. Look at it at 390 pixels before you push.
- **A new one** is three things: the component, its caption in `captions.ts` under the name
  of its tag, and its export in `docs.ts`. The Markdown outputs print the caption of any tag
  named in `captions.ts`.

## Stack notes

- **TypeScript.** `astro check` does not support TypeScript 7.0, so this app's `typescript` is
  version 6. The snippet gate runs TypeScript 7 through the `typescript-7` alias, the compiler
  the library itself is checked with.
- **`satteri`** is a direct dependency on purpose: see the comment in `astro.config.mjs`.
- **`viem`** is a dev dependency so that the pages comparing the two libraries are typechecked.
- **`react`** and `@types/react` are dev dependencies so that the `tsx` fences of the browser
  guides are typechecked. The site itself uses no React.
- **Lint and format.** The root config ignores this app for linting, and its
  `src/content/**` for formatting.
