# ethect documentation site

The user documentation of `@ethect/core`, `@ethect/walletconnect` and `@ethect/ui`: an
[Astro Starlight](https://starlight.astro.build) site with a custom theme. Every code example is
typechecked against the built packages, and a coverage check fails when a public module or method
has no page.

## Structure

The site has four tabs. Each has a sidebar of its own, and `sidebar.mjs` holds all four.

| Tab               | URL prefix                                                        | Documents                                                                                                |
| ----------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Guides**        | `/getting-started/`, `/guides/`, `/concepts/`                     | what a newcomer reads first, and one guide per thing a reader wants to do                                |
| **Reference**     | `/reference/`, and `/rpc/` for the JSON-RPC part, with its guides | every function of `@ethect/core` and its entry points, then `@ethect/core/rpc`, the low-level layer      |
| **WalletConnect** | `/walletconnect/`, with its guides in `/walletconnect/guides/`    | `@ethect/walletconnect`: use it in an app, build a wallet, run a relay, then the reference of each entry |
| **Wallet UI**     | `/ui/`, with its guides in `/ui/guides/`                          | `@ethect/ui`: put the button on a page, make it yours, then the reference of the tag and its components  |

- **The tab of a page comes from its address.** `src/components/navigation.ts` names the tabs,
  for the header, the drawer of a phone, and the line above a title.
- **A label is what a reader looks for**, in three words at most: `Send a transaction`, `Pay the
  gas`. No two pages have the same label or the same title, whatever their tab.
- **A group of guides holds seven pages at most.** A page that has one example and few words is
  a variation of its neighbour, not a page.
- **A section of the reference is what a program does**, and a row of it is a module: a plain
  name with the name of the API as its badge, `Functions` + `Fn`. The badge is what is typed.
- **A module is one row.** A module of one page is a link. A module of several is a group that
  starts with its overview, and a page added to a module goes inside its group. Nothing that
  exists has to move.
- **A page that moves leaves a redirect.** Add its old address to `redirects.mjs`. The build
  writes `_redirects` from it, and fails when the new address is no page.
- **A general page may call the low-level layer in its examples**, as long as its subject is
  general: connecting, handling errors, testing.
- **No placeholder pages.** A page appears when its export does. The landing page, Why ethect
  and the JSON-RPC overview say what the library holds, and what it does not have.

## Commands

From the repository root, the library must be built before the gates run:

```bash
vp install                               # builds @ethect/core and @ethect/ui: the site has a live button
vp run -r build                          # builds the packages, then this site
```

From `apps/docs`:

```bash
bun run dev                              # the site, with reload
bun run format:code                      # formats every ts and tsx fence at 80 characters
bun run check:format                     # fails if a fence is not formatted. It needs no build
bun run check:guides                     # fails if a guide is too long, or marks a line it does not explain
bun run check:guides guides/errors       # one guide, even one that is still to be written again
bun run check:snippets                   # typechecks every ts and tsx fence, and the READMEs
bun run check:snippets guides/errors     # only the pages whose path contains a filter
bun run check:packages                   # packs the packages: what an agent reads in them, its links, its size
bun run check:coverage                   # every export of the entry points has a page
bun run check:pages                      # opens the built site in Chromium: what a page runs, and what its policy refuses
bun run build                            # the full gate: MDX, every internal link and anchor
bun run typecheck                        # tsc, on the components and scripts
node scripts/picture-wallet-demo.ts      # takes the pictures of the live button, of the built site
```

The same scripts run through Vite+ from the root: `vp run @ethect/docs#check:snippets`.
`vp run ready` at the root runs them after the tests and the builds.

- **Run the full build before pushing.** The snippet gate does not render MDX or check links.
  The build fails on a link to a page or a heading that does not exist.
- **The build prints no warning.** Keep it that way.
- **A page runs the scripts of the site and no other.** A service that adds a script to the pages, such as
  the analytics of Cloudflare, needs its address in the `script-src` of `public/_headers` first.

## Where things are

| Path                          | What                                                                                         |
| ----------------------------- | -------------------------------------------------------------------------------------------- |
| `site.mjs`                    | the site URL, the repository and npm links, the title and description: change them here only |
| `sidebar.mjs`                 | the four sidebars: a new page must be added here. Its header says where it goes              |
| `redirects.mjs`               | the old address of each page that moved, and the new one                                     |
| `policy.mjs`                  | the scripts that a page may run: the build adds their hashes to `public/_headers`            |
| `src/content/docs/**`         | the pages, by the prefix of their address: `guides/`, `reference/`, `rpc/`, `ui/` and so on  |
| `src/styles/tokens.css`       | design tokens (`--site-*`), dark by default, light under `data-theme="light"`                |
| `src/styles/theme.css`        | maps the tokens onto Starlight's `--sl-*` variables and restyles its chrome                  |
| `src/components/*.astro`      | Starlight overrides (header, sidebar, page title, right column, hero), listed in the config  |
| `src/components/Mark.astro`   | the pixel diamond and its hero and header gestures                                           |
| `src/components/motion/`      | the shared playback clock, execution paths and the portfolio player                          |
| `src/components/landing.ts`   | what the landing page imports: `Section` and the figures under it                            |
| `src/components/landing/`     | the landing page's components, and `content.ts`, the copy they and its Markdown share        |
| `public/favicon.svg`          | the pixel diamond in the browser tab                                                         |
| `ec.config.mjs`               | Expressive Code, for every code block: here so that the `<Code>` component can read it       |
| `src/components/docs.ts`      | what a page imports: `Files`, `Requests`, `Phase`, `Request` and the diagrams                |
| `src/components/docs/`        | the components a page writes: files as tabs, and the list of requests                        |
| `src/components/diagrams/`    | one component per diagram, the frame they share, and `captions.ts`                           |
| `src/components/wallet-demo/` | the live button of the Wallet UI guides, its made-up wallets and nodes, and its pictures     |
| `src/pages/[...slug].md.ts`   | serves every page as Markdown at `<path>.md` (the conversion is `src/lib/page-markdown.ts`)  |
| `src/pages/llms*.txt.ts`      | `/llms.txt`, `/llms-full.txt` and `/llms-small.txt`, assembled from that Markdown            |
| `src/pages/404.astro`         | the 404 page (Starlight's built-in one is disabled)                                          |
| `scripts/format-code.ts`      | the code of the pages at 80 characters, with the lines a fence marks moved along             |
| `scripts/check-guides.ts`     | the form of a guide: its budgets are the constants at the top                                |
| `scripts/check-snippets.ts`   | the snippet gate                                                                             |
| `scripts/check-pages.ts`      | one page of each kind, used in a browser with the headers of the site                        |
| `scripts/check-coverage.ts`   | the coverage gate: the entry points and their exports are read from the built package        |
| `cloudflare.config.ts`        | the Cloudflare Workers static-assets deployment (`bun run deploy`), served at `ethect.dev`   |

## Design

Pixel Peak uses locally served DM Sans and DM Mono. `src/styles/tokens.css` defines both
palettes and maps the existing diagram colours. Layout and navigation live in
`src/styles/navigation.css`. The landing page uses `landing/content.ts` and
`landing/examples.ts` for both the rendered examples and `/index.md`.

### Adding an execution scene

1. Import `Trace` from `~/components/docs` in the MDX and place `<Trace />` on its own
   line below the existing `Under the hood` heading. Keep the first useful code before it.
2. Key a storyboard by the page ID (for example `reference/call/all`) in the corresponding
   file under `src/components/motion/`: `guides.ts`, `network.ts`, `operations.ts` or
   `signing.ts`. Give each path a label, a short `summary` of the scenario and ordered
   `[actor, explanation, operation]` steps.
   Keep the operation at most 24 characters. Check the sequence against the core implementation.
3. `Trace.astro` prints every explanation and `Playback.astro` supplies the common controls.
   Set `names` to one short button label per step (up to eight characters). Give each
   path a `demo.api` from the example and one `[action, input, field, result, failed?]`
   entry in `demo.moves` per step. Use a device from `demo.ts` for a round trip, `push`
   or `announce` for an incoming event, or a local action such as `hash` or `decode`.
   Reuse a field to show its value changing. A path has room for three fields.
   For custom timing, the contract guides use `family: "exchange"` with timed `moves`
   and `slots`. Pair any new family's static frame with a lazy renderer in
   `trace-scene.ts` (three seconds per step).
   An `example` can also reuse a landing scene with the same duration. `traceMarkdown`
   writes the same paths for Markdown, Copy page and LLM exports. The reading guide uses
   `<Portfolio />` and `portfolio.ts` with the same playback controls.
4. Run `vp run @ethect/docs#check:coverage`, the snippet gate and the build. Check the deep
   link, both themes, narrow screens, reduced motion and script-free output. Illustrations use
   `motion/timeline.ts` and never connect to a node or request a signature.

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
  shows. The bundle sizes on the Bundle size page say how they were measured.
- **Nothing that is not built.** Every export of the package is built, and the coverage gate
  fails when one is named on no page of its module. A page never documents what is planned.
- **Imports follow the entry points.** The modules of the library, `Address`, `Hex`, `Hash`,
  `Quantity`, `Transport`, `Eip1193` and the errors come from `@ethect/core`. `Ens` comes from
  `@ethect/core/ens`. `Mnemonic` comes from `@ethect/core/mnemonic`, and a word list from the path
  after it. `Safe` and `SafeApp` come from `@ethect/core/safe`, `Siwe` and `Recap` from
  `@ethect/core/siwe`. The chains come from `@ethect/core/chains`. The namespaces, the wire
  types, `Method` and `Subscription` come from `@ethect/core/rpc`. The test tools come from
  `@ethect/core/testing`.
  `WalletConnect` comes from `@ethect/walletconnect`, `Wallet` from `@ethect/walletconnect/wallet`,
  `Relay` from `@ethect/walletconnect/relay`, and `RelayServer` from
  `@ethect/walletconnect/server`. `WalletUi` and the components come from `@ethect/ui`, and a
  language from `@ethect/ui/locales`. The gates refuse anything else.
- **Secrets are never written.** A private key is read with `Config.Redacted("PRIVATE_KEY")`,
  and so is a URL with a key in it. No example holds one, not even a fake one.
- **A line is marked only to point at it.** The sentence just before the code says what the
  marked lines show, with the word "marked". `check:guides` fails on any other mark in a guide.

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
- **Guide** (`guides/transactions.mdx`): one thing a reader wants to do, in the order they do
  it. See [the form of a guide](#the-form-of-a-guide).

Frontmatter is `title` and a single-line `description`, the page's first sentence. Quote it
when it contains `: `.

## The form of a guide

A reader copies the files from top to bottom, runs them, and has the result. Five pages to match:
`guides/contracts`, `guides/transactions`, `guides/ens-lookup`, `guides/ens-update` and
`walletconnect/guides/connect`.

1. **Two or three lines**: what you will have, and what you need.
2. **`## 1. Define`**: the contract, the names, the constants. Data only.
3. **`## 2. Write the program`**: functions that say what they do, and not where.
4. **`## 3. Wire it`**: the node, the key or the wallet, in one file that runs.
5. **`## Run it`**: the command, and what it prints, copied from a real run.
6. **`## Variations`**: a bold name, a sentence or two, a block.
7. **`## When it fails`**: a table with the failure, what happened, and what to do.
8. **`## Under the hood`**, when a picture exists: a sentence, the picture, a link to the
   reference. The list of requests is in the reference.
9. **`## Next`**: five links at most.

- **When there are several ways, show them first.** One small example each, side by side, then a
  table that says when to take which.
- **The budgets**: 700 words, 60 between two blocks, 45 in a paragraph, 40 lines in a block, two
  tables of eight rows, three lists of five items. `check:guides` counts them. A page that is a
  list to look things up in, such as Coming from viem, has no budget of words, tables and lists.
- **A test runs the files of the page**, with `programs` of `packages/core/test/harness/page.ts`:
  it reads them from the MDX, so they cannot differ. Write one when the program sends, signs or
  adds up money.

## What a package ships

A coding agent reads the package that is installed, often with no network. Each package has:

- **`docs/`**, the guides as Markdown. `scripts/package-docs.ts` writes it at the end of the `build` of
  the package, with the code that makes the `.md` pages of the site. It is never committed.
- **`docs/api.md`**, one line for each function, with the file that declares it. The pages of the
  reference stay on the site: they would add 738 kB to the 1.1 MB of `@ethect/core`, and the comments of the
  `.d.mts` files say most of it.
- **`AGENTS.md`**, written by hand, and `CLAUDE.md`, the same bytes. Edit the first and copy it.

A line of `AGENTS.md` is there because an agent went wrong without it. Give it whole programs, what does not
compile and what to write instead, what loses money, and the page to read for the rest. An agent reads all of
it each time: 25 kB at most for the core, and 8 kB for the others. `check:snippets` compiles its programs, and
`check:packages` finds each file and each function that it names.

## Code fences

Every ` ```ts ` and ` ```tsx ` fence must typecheck on its own against the built library, with
the options of a strict project: `strict` and `noUncheckedIndexedAccess`.

- `{5}` or `{5-7}` marks focus lines: the rest of the block is dimmed until hovered. The sentence
  before the block says what they show.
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
- `{` starts an expression in MDX prose: keep braces inside a code span or a fence, or write
  `\{`, as in `Safe\{Wallet}`.

## Components

A page that uses one imports it on the line after its frontmatter, followed by an empty line:

```text
import { Files, Request, Requests } from '~/components/docs';
```

No script is loaded for any of them, but for [the live button](#the-live-button). The Markdown
outputs (`<path>.md`, `llms-full.txt`) are written by `src/lib/page-markdown.ts`, which knows each
one: a new component needs a rule there, or its tag is dropped and its text is kept.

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

One row per request, in the order they are sent. Each row says who is asked. Every page of the
reference lists its requests this way. A guide links to that list.

```text
<Requests>
  <Phase when="a click, `Tx.submit`">
    <Request to="wallet" method="eth_chainId">which chain the wallet is on</Request>
    <Request to="wallet" method="eth_sendTransaction" gives="a hash">the prompt</Request>
    <Case when="4001" fails="`SignerRejected`" />
  </Phase>
  <Request to="node" method="eth_getFilterChanges" repeat="at the pace of the blocks">the new logs</Request>
  <Request to="program">nothing is sent: the hash is plain data</Request>
</Requests>
```

| Tag        | Prop     | Is                                                                                        |
| ---------- | -------- | ----------------------------------------------------------------------------------------- |
| `Request`  | `to`     | who is asked: `node`, `wallet`, `signer`, `program`, or `other` with a `label`. See below |
|            | `label`  | a name in place of the usual one: `Call.Reader`, `node of 8453`, `encode`                 |
|            | `method` | the request as it is sent, with its parameters when they matter                           |
|            | `repeat` | when the request is sent again: `at each new block`                                       |
|            | `gives`  | what the row ends with, when the list ends there: `its hash`                              |
|            | `fails`  | the failure the row ends in: `` `TxReverted` ``                                           |
|            | the text | what the request is for. A row is one line of source                                      |
| `Phase`    | `when`   | what starts the rows it holds: a call, or a situation. Backticks make code                |
|            | `apart`  | the rows are not a sequence, one per kind or per value: no rail between them              |
| `Case`     | `when`   | a branch: what follows when the answer above is this one. It hangs from the row before it |
|            | `gives`  | what the branch ends with                                                                 |
|            | `fails`  | the failure the branch ends in                                                            |
|            | inside   | rows and other cases, each on its line, or one line of text when nothing is asked         |
| `Requests` | `apart`  | as on `Phase`, for a list without phases                                                  |

- **Who is asked.** `node` is your node, `wallet` the wallet, and `signer` whoever signs when
  the page does not say which: a wallet, or a key held by your program. `program` is a step
  with no request. `other` is anyone else, named by its `label`: a gateway, an account in a
  KMS.
- **A branch is a `Case`, not a sentence.** `4902, and a Chain was given` is a case that holds
  the two requests it leads to. `4001` is a case that `fails`. Cases nest as deep as the facts
  do: [`Tx.wait`](src/content/docs/reference/tx/wait.mdx) has three levels.
- **An outcome is `gives` or `fails`.** On a case that holds rows it is written after them, as
  it happens after them.
- **A long request takes the width of the list.** Past 64 characters the request is set on a
  line of its own, and what it is for goes under it. Nothing to write: the row measures itself.
- **Keep both quotes out of one attribute.** An attribute is between `"` or between `'`, so a
  value holds one kind only: write `the runtime code of Multicall3`, not `Multicall3's`.

The colours and the marks are the ones of the diagrams: blue and square for your node, lilac
and round for the wallet, lilac and hollow for the signer. An outcome has an arrow before it and
a failure a cross, so the colour is never the only sign. In Markdown a row is
``- **your node** `eth_call`: what for → what it gives``, and a case is an item under the row
before it, with what it holds under it.

What is not a list of requests stays a ` ```text ` fence: a layout of bytes, the shape of a
value, a message as it prints, a drawing of blocks.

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

### The live button

`<WalletDemo />` is the button of `@ethect/ui` itself, in a small page of its own. With
`look="green"` it has the variables of the guide Change the look.

- **Nothing is real there.** The wallets and the nodes are in `wallet-demo/made-up.ts`. No request
  leaves the page, and nothing is stored.
- **It is loaded when a reader asks for it**: at the focus of "Try it", or at a press. Until then,
  and without JavaScript, there is a picture.
- **The pictures are of the button itself.** When its look changes, build the packages and the
  site, run `node scripts/picture-wallet-demo.ts`, look at the eight, and build the site again.

## Stack notes

- **TypeScript.** One compiler, the 7.1 of the whole repository. `tsc` reads `.astro` files
  through `@astrojs/ts-content-mapper`, which `tsconfig.json` names and `--runExternalCode` allows.
  The scripts read the pages and the declarations through its API, `typescript/sync`.
- **`satteri`** is a direct dependency on purpose: see the comment in `astro.config.mjs`.
- **`viem`** is a dev dependency so that the pages comparing the two libraries are typechecked.
- **`react`** and `@types/react` are dev dependencies so that the `tsx` fences of the browser
  guides are typechecked. The site itself uses no React.
- **Lint and format.** The root config ignores this app for linting, and its
  `src/content/**` for formatting.
