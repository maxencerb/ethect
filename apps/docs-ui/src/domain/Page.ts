/**
 * What a documentation page is made of, as the Markdown plugin checks it at build time: its
 * frontmatter, and the islands its Markdown may hold. An island or an attribute not listed here
 * fails the build, with its line.
 *
 * `vite.config.ts` passes these to the plugin, and `pages/DocPage.ts` renders the same names.
 */
import { Schema } from "effect";

/** Every page has a title and a description: the `<title>`, the `h1` and the search snippet. */
export const Frontmatter = Schema.Struct({
  title: Schema.String,
  description: Schema.String,
});
export type Frontmatter = typeof Frontmatter.Type;

/**
 * The slug of the page in a file, from its path under `content/`: `guides/ssr.md` is the page
 * `guides/ssr`, and `reference/tx/index.md` the page `reference/tx`.
 */
export const slugOfFile = (file: string): string =>
  file.replace(/\.md$/, "").replace(/(^|\/)index$/, "");

const optional = Schema.optionalKey(Schema.String);

/**
 * Block islands. Containers (`:::Name`) hold Markdown; leaves (`::Name`) only attributes.
 *
 * "Under the hood" lists: what is asked, of whom, in the order it happens.
 *
 *     :::::Requests
 *     ::::Phase{when="`Tx.send(call)`, with a wallet"}
 *     ::Request{to="wallet" method="eth_chainId" note="is it on the chain of your node?"}
 *     ::Case{when="4001" fails="`SignerRejected`"}
 *     ::::
 *     :::::
 *
 * A closing `:::` closes every island opened with as many colons or fewer, so an island holds
 * others only when it is opened with more colons than they are.
 */
export const Islands = {
  /** A list of requests. `apart`: rows that are not a sequence, drawn without a rail. */
  Requests: Schema.Struct({ apart: optional }),
  /** The rows of one call or one situation. `when` is what starts them. */
  Phase: Schema.Struct({ when: Schema.String, apart: optional }),
  /** One request (`method`), or one thing done without one. `note`: what it is for. */
  Request: Schema.Struct({
    to: Schema.Literals(["node", "wallet", "signer", "program", "other"]),
    label: optional,
    method: optional,
    note: optional,
    repeat: optional,
    gives: optional,
    fails: optional,
  }),
  /** A branch: what follows when the answer above is `when`. Holds rows, or says `note`. */
  Case: Schema.Struct({ when: Schema.String, note: optional, gives: optional, fails: optional }),
  /** The files of one example, a tab per code fence. Each fence has a `title`. */
  Files: Schema.Struct({}),
  /** An aside. */
  Note: Schema.Struct({ title: optional }),
  Caution: Schema.Struct({ title: optional }),
  /** A target for links to `#id`, where no heading is. */
  Anchor: Schema.Struct({ id: Schema.String }),
  /** A fold: what most readers skip, behind its `summary`. */
  Details: Schema.Struct({ summary: Schema.String }),
  /** The page's simulated execution trace: its data is `motion/trace.ts`'s, by slug. */
  Trace: Schema.Struct({}),
  /** Diagrams, drawn by `components/diagrams`. */
  IndexerPages: Schema.Struct({}),
  MergedReads: Schema.Struct({}),
  NonceLock: Schema.Struct({}),
  SendPlan: Schema.Struct({}),
  ThreeLayers: Schema.Struct({}),
  TwoServices: Schema.Struct({}),
  /** The simulated portfolio read, drawn by `components/motion/Portfolio.ts`. */
  Portfolio: Schema.Struct({}),
} as const;
