// The copy of the landing page that is not prose of `index.mdx`: the hero's facts, the install
// commands, and what the figures under each section show. The components of `landing/` render
// it, and `src/lib/page-markdown.ts` writes it as Markdown for `/index.md` and the llms outputs,
// so the page and its Markdown say the same thing.
//
// Every claim here is one the package's README also makes, or one its code shows: the counts,
// the error tags, the nodes it is tested against. Change one only with the code.
import { PACKAGE_NAME } from "../../../site.mjs";

/** The four short claims under the hero. */
export const facts = [
  {
    term: "A contract from its signatures",
    detail: "Functions, events and errors, typed. A call is plain data: it is read, or sent.",
  },
  {
    term: "Reads merge by themselves",
    detail: "Reads issued together leave as one multicall, at one block.",
  },
  {
    term: "One line sends",
    detail:
      "With a key or a wallet: signed, sent and waited for. One prompt where the wallet batches.",
  },
  {
    term: "Errors are values",
    detail: "Tagged failures, the custom errors of a contract among them. No effect throws.",
  },
] as const;

/** The install line's package managers. Versions are published under the `alpha` tag. */
export const managers = [
  { id: "bun", command: `bun add ${PACKAGE_NAME}@alpha effect` },
  { id: "npm", command: `npm install ${PACKAGE_NAME}@alpha effect` },
  { id: "pnpm", command: `pnpm add ${PACKAGE_NAME}@alpha effect` },
  { id: "yarn", command: `yarn add ${PACKAGE_NAME}@alpha effect` },
  { id: "deno", command: `deno add npm:${PACKAGE_NAME}@alpha npm:effect` },
] as const;

/** `Effect<A, E, R>`, with the type of `Tx.send` in its three places. */
export const anatomy = [
  {
    key: "a",
    type: "Receipt",
    term: "What it returns",
    detail: "The receipt of the block it landed in, once the node has it.",
  },
  {
    key: "e",
    type: "Failure<E>",
    term: "How it can fail",
    detail: "SignerRejected, TxReverted with the contract's own error, TxDropped: each by its tag.",
  },
  {
    key: "r",
    type: "Sender | Transport",
    term: "What it needs",
    detail: "Someone who signs and sends, and a node. Which ones is decided where it runs.",
  },
] as const;

/** Who a lane asks, or what it waits on. `end` is how the segment ends, once it has. */
export type SegmentKind = "node" | "wallet" | "ok" | "wait";
export interface Segment {
  readonly t0: number;
  readonly t1: number;
  readonly kind: SegmentKind;
  readonly text: string;
  readonly end?: "ok" | "fail";
}
export interface Lane {
  /** Who is asked, then what for: `node`, `eth_call`. */
  readonly who: string;
  readonly what?: string;
  readonly segments: ReadonlyArray<Segment>;
  /** What the lane gives back, and when, on the program's clock. */
  readonly out?: {
    readonly at: number;
    readonly text: string;
    readonly tone?: "ok" | "fail" | "warn";
  };
}
export interface Run {
  readonly id: string;
  readonly api: string;
  readonly title: string;
  readonly description: string;
  readonly code: string;
  /** The length of the program, in milliseconds of its clock. */
  readonly total: number;
  readonly lanes: ReadonlyArray<Lane>;
  /** What the footer says once it is over. */
  readonly done: string;
}

/**
 * Four programs, drawn as lanes on one clock. The requests are the ones the reference lists
 * under each function (`Call.all`, `Tx.send`); the timings are an illustration, not a measure.
 */
export const runs: ReadonlyArray<Run> = [
  {
    id: "call-all",
    api: "Call.all",
    title: "Three reads, one request",
    description: "Reads issued together leave as one multicall, at one block.",
    code: `const holding = Call.all({
  symbol: { to: USDC, data: Erc20.symbol() },
  decimals: { to: USDC, data: Erc20.decimals() },
  balance: { to: USDC, data: Erc20.balanceOf(OWNER) },
});`,
    total: 1300,
    lanes: [
      {
        who: "symbol()",
        segments: [{ t0: 0, t1: 1200, kind: "wait", text: "merged" }],
        out: { at: 1200, text: '"USDC"', tone: "ok" },
      },
      {
        who: "decimals()",
        segments: [{ t0: 0, t1: 1200, kind: "wait", text: "merged" }],
        out: { at: 1200, text: "6", tone: "ok" },
      },
      {
        who: "balanceOf()",
        segments: [{ t0: 0, t1: 1200, kind: "wait", text: "merged" }],
        out: { at: 1200, text: "42191050n", tone: "ok" },
      },
      {
        who: "node",
        what: "eth_call",
        segments: [{ t0: 120, t1: 1200, kind: "node", text: "aggregate3 · block 21004113" }],
        out: { at: 1200, text: "1 request" },
      },
    ],
    done: "success · 1 request",
  },
  {
    id: "tx-send",
    api: "Tx.send",
    title: "One call sends",
    description: "Signed, sent and waited for. The node and the signer are provided where it runs.",
    code: `const receipt = yield* Tx.send({
  to: USDC,
  data: Erc20.transfer(TO, balance / 2n),
});
// Effect<Receipt, Failure<E>, Sender | Transport>`,
    total: 3000,
    lanes: [
      {
        who: "node",
        what: "prepare",
        segments: [{ t0: 0, t1: 520, kind: "node", text: "fees · gas · nonce" }],
      },
      {
        who: "signer",
        what: "sign",
        segments: [{ t0: 520, t1: 820, kind: "wallet", text: "secp256k1" }],
        out: { at: 820, text: "signed" },
      },
      {
        who: "node",
        what: "send",
        segments: [{ t0: 820, t1: 1120, kind: "node", text: "eth_sendRawTransaction" }],
        out: { at: 1120, text: "0x9f3c…e21a" },
      },
      {
        who: "node",
        what: "wait",
        segments: [{ t0: 1120, t1: 2900, kind: "node", text: "next block", end: "ok" }],
        out: { at: 2900, text: "block 21004114", tone: "ok" },
      },
    ],
    done: "success · receipt",
  },
  {
    id: "catch-tag",
    api: "Effect.catchTag",
    title: "A failure is a value",
    description:
      "The wallet says no. The failure has a tag, and catching it takes it out of the type.",
    code: `const deposit = { to: VAULT, data: Erc4626.deposit(amount, ME) };
Tx.send(deposit).pipe(
  Effect.catchTag("SignerRejected", () =>
    Effect.succeed("You refused to sign")),
);`,
    total: 2000,
    lanes: [
      {
        who: "wallet",
        what: "prompt",
        segments: [{ t0: 0, t1: 1400, kind: "wallet", text: "waiting for you", end: "fail" }],
        out: { at: 1400, text: "✕ SignerRejected", tone: "fail" },
      },
      { who: "node", what: "send", segments: [], out: { at: 1400, text: "— not sent" } },
      {
        who: "catchTag",
        segments: [{ t0: 1400, t1: 1750, kind: "ok", text: "handler" }],
        out: { at: 1750, text: "✓ handled", tone: "ok" },
      },
    ],
    done: "success · failure handled",
  },
  {
    id: "retry",
    api: "Effect.retry",
    title: "Retry a read, not a send",
    description:
      "The node drops two requests. An exponential schedule tries again, four times at most.",
    code: `ownerOf(nft, tokenId).pipe(
  Effect.retry({
    while: (error) => error._tag === "TransportError",
    schedule: Schedule.exponential("250 millis"),
    times: 4,
  }),
);`,
    total: 2100,
    lanes: [
      {
        who: "attempt 1",
        segments: [{ t0: 0, t1: 400, kind: "node", text: "eth_call", end: "fail" }],
        out: { at: 400, text: "TransportError", tone: "warn" },
      },
      {
        who: "attempt 2",
        segments: [
          { t0: 400, t1: 650, kind: "wait", text: "250ms" },
          { t0: 650, t1: 1050, kind: "node", text: "eth_call", end: "fail" },
        ],
        out: { at: 1050, text: "TransportError", tone: "warn" },
      },
      {
        who: "attempt 3",
        segments: [
          { t0: 1050, t1: 1550, kind: "wait", text: "500ms" },
          { t0: 1550, t1: 1950, kind: "node", text: "eth_call", end: "ok" },
        ],
        out: { at: 1950, text: "0x7099…79C8", tone: "ok" },
      },
    ],
    done: "success · 3 attempts",
  },
];

/** The entry points of the package, each with the page that starts it. */
export const entries = [
  {
    path: PACKAGE_NAME,
    title: "The main APIs",
    detail:
      "Contracts (Abi, Fn, Err, Ev, Contract and the four standards), reads and sends (Call, Tx, Signer), wallets, transports, errors and primitives.",
    names: "Erc20 · Call · Tx · Signer",
    href: "/reference/contract/",
  },
  {
    path: `${PACKAGE_NAME}/rpc`,
    title: "The JSON-RPC layer",
    detail:
      "Every method as a typed function that returns an Effect, with the wire types it takes and gives.",
    names: "161 methods · 5 subscriptions",
    href: "/rpc/",
  },
  {
    path: `${PACKAGE_NAME}/chains`,
    title: "Chains",
    detail:
      "Ten chains as plain data: their public URLs, their block time and where Multicall3 is. Another one is written the same way.",
    names: "mainnet · base · optimism · anvil",
    href: "/reference/chains/",
  },
  {
    path: `${PACKAGE_NAME}/ens`,
    title: "Names",
    detail:
      "A name to an address and back, its text records and its avatar. An empty Option where there is none.",
    names: "Ens",
    href: "/reference/ens/",
  },
  {
    path: `${PACKAGE_NAME}/testing`,
    title: "Test tools",
    detail: "A local anvil node, a mock provider, a wallet and a signer for tests.",
    names: "AnvilNode · MockProvider · TestWallet · TestSigner",
    href: "/reference/testing/",
  },
] as const;

/** Where it stands: the nodes it runs against, what it holds and what it does not. */
export const status = {
  testedAgainst: "anvil",
  readsAlsoAgainst: ["Geth", "reth", "Erigon", "Nethermind"],
  holds: [
    { text: "Contracts from their signatures", note: "or from the ABI you have" },
    { text: "Reads that merge into one multicall" },
    { text: "Sends with a key or a wallet", note: "one prompt where it batches" },
    { text: "Secrets as `Redacted`", note: "never in a log" },
  ],
  lacks: [
    { text: "A React package" },
    { text: "A WalletConnect connector" },
    { text: "Every chain", note: "ten are there, another is data you write" },
    { text: "Unit helpers", note: "Effect's BigDecimal does that" },
  ],
} as const;

/** The closing band, on the hero's ground. */
export const closing = {
  title: "Install it, and run a first program",
  text: "The quick start reads from a local anvil node, then sends it a transaction.",
} as const;

const item = ({ text, note }: { readonly text: string; readonly note?: string }) =>
  `- ${text}${note ? `, ${note}` : ""}`;

/**
 * The figures of the landing page as Markdown, by the name of their tag. A figure has no prose
 * of its own in `index.mdx`, so without this its content would be missing from `/index.md`.
 */
export const landingMarkdown: Record<string, () => string[]> = {
  Anatomy: () => [
    "`Effect<Receipt, Failure<E>, Sender | Transport>`",
    "",
    ...anatomy.map((part) => `- **${part.term}**: \`${part.type}\`. ${part.detail}`),
  ],
  Runs: () =>
    runs.flatMap((run) => [
      `**${run.title}** (\`${run.api}\`): ${run.description}`,
      "",
      "```ts",
      ...run.code.split("\n"),
      "```",
      "",
    ]),
  Entries: () =>
    entries.map(
      (entry) => `- [\`${entry.path}\`](${entry.href}), **${entry.title}**: ${entry.detail}`,
    ),
  Status: () => [
    `Tested against ${status.testedAgainst}. The reads of the JSON-RPC layer also run against ${status.readsAlsoAgainst.join(", ")}.`,
    "",
    "What it holds:",
    "",
    ...status.holds.map(item),
    "",
    "What it does not:",
    "",
    ...status.lacks.map(item),
  ],
  Closing: () => [
    `## ${closing.title}`,
    "",
    closing.text,
    "",
    "```sh",
    managers[1].command,
    "```",
    "",
    "- [Quick start](/getting-started/quick-start/)",
  ],
};
