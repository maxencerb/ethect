/**
 * What the landing page says outside its Markdown (`content/index.md`): the install commands,
 * the transfer in the hero, the parts of its type, the package's entry points, the project's
 * status and the agent prompt. `landingMarkdown` writes each figure as Markdown, for the page's
 * Markdown twin.
 */
import pkg from "@ethect/core/package.json" with { type: "json" };

import { REPO_URL, SITE_URL } from "../site.ts";
import { runs } from "./runs.ts";

export const release = { version: `v${pkg.version}`, href: `${REPO_URL}/releases` };
export const dependencies = Object.keys(pkg.dependencies);
export const peers = Object.keys(pkg.peerDependencies);

/** A prerelease installs from its tag (`@ethect/core@alpha`), a release from `latest`. */
const tag = pkg.version.split("-")[1]?.split(".")[0];
const spec = tag ? `${pkg.name}@${tag}` : pkg.name;
const packages = [spec, ...peers];

export const managers = ["bun", "npm", "pnpm", "yarn", "deno"].map((id) => {
  const action = id === "npm" ? "install" : "add";
  const names = id === "deno" ? packages.map((name) => `npm:${name}`) : packages;
  return { id, command: [id, action, ...names].join(" ") };
});
export type Manager = (typeof managers)[number];

/** The install command of `id`, or the first manager's. */
export const installCommand = (id: string): string =>
  (managers.find((manager) => manager.id === id) ?? managers[0]!).command;

/** The hero's links: the main one beside the install command, the others under it as text. */
export const heroLinks = {
  main: { text: "Get started", href: "/getting-started/quick-start" },
  more: [
    { text: "Why ethect?", href: "/getting-started/why-ethect" },
    { text: "GitHub", href: REPO_URL },
  ],
} as const;

export const transferCode = `const transfer = Effect.gen(function* () {
  const receipt = yield* Tx.send({
    to: USDC,
    data: Erc20.transfer(to, amount),
  });
  return receipt;
});`;

export const transferGuide = "/guides/write-contract";

/** The steps the hero's transfer plays, with the second each one starts at. */
export const transferSteps = [
  { name: "Prepare", status: "Encoding transfer…", at: 0 },
  { name: "Sign", status: "Signing transaction…", at: 1.15 },
  { name: "Send", status: "Sending signed bytes…", at: 2.2 },
  { name: "Receipt", status: "Waiting for a block…", at: 3.25 },
] as const;

export const anatomy = [
  {
    type: "Receipt",
    term: "What comes back",
    detail:
      "`Tx.send` waits for the transfer to land in a block. Read `receipt.blockNumber` to see which one.",
  },
  {
    type: "Tx.Failure<never>",
    term: "What can fail",
    detail:
      "The token declares no custom errors, but the transfer can still fail. Catch `SignerRejected` and TypeScript still tracks `TxReverted` and the other failures.",
  },
  {
    type: "Sender | Transport",
    term: "What you supply",
    detail:
      "Choose a signer and a node when you run the program. Switch from a key to a wallet without changing the transfer.",
  },
] as const;

export const entries = [
  {
    path: pkg.name,
    title: "Contracts, wallets and events",
    detail: "Use an ABI, write a signature or start with a built-in token standard.",
    names: "Erc20 · Call · Tx · Signer",
    href: "/reference/contract",
  },
  {
    path: `${pkg.name}/rpc`,
    title: "JSON-RPC",
    detail: "Call a node or wallet method directly with typed inputs and results.",
    names: "161 methods · 5 subscriptions",
    href: "/rpc",
  },
  {
    path: `${pkg.name}/chains`,
    title: "Chains",
    detail: "Look up a chain’s endpoints, block time and Multicall3 address.",
    names: "mainnet · base · optimism · anvil",
    href: "/reference/chains",
  },
  {
    path: `${pkg.name}/ens`,
    title: "ENS",
    detail:
      "Resolve a name, look up an address or fetch an avatar. A missing record gives an empty Option.",
    names: "Ens",
    href: "/reference/ens",
  },
  {
    path: `${pkg.name}/testing`,
    title: "Test tools",
    detail: "Run a program on a local node or test it with a mock provider, wallet or signer.",
    names: "AnvilNode · MockProvider · TestWallet · TestSigner",
    href: "/reference/testing",
  },
] as const;

export const status = {
  notice: "The API is in alpha and can change between releases.",
  clientList: "/rpc#clients-it-has-been-run-against",
  limitations: "/getting-started/why-ethect#what-it-does-not-have",
  tests: [
    { label: "Local test suite", icon: "code", targets: ["Anvil"] },
    {
      label: "JSON-RPC reads",
      icon: "layers",
      targets: ["Geth", "reth", "Erigon", "Nethermind"],
    },
    { label: "Wallet tests", icon: "shield", targets: ["Simulated providers only"] },
  ],
  holds: [
    "Define a contract from its ABI or typed function, event and error signatures.",
    "Batch compatible reads into a single multicall at one block.",
    "Sign with a key or a wallet. A wallet that batches can show one prompt for several calls.",
    "Match failures by tag, including a contract’s own errors. Keep keys and private URLs in Redacted values.",
  ],
  lacks: [
    "No React package or WalletConnect connector. Supply your own provider.",
    "Ten chains ship with the package. Define another with Chain.make.",
    "No unit helpers. Use Effect’s BigDecimal for decimal amounts.",
    "No automatic retries. Apply a retry policy to the reads that need one.",
  ],
} as const;

export const closing = {
  title: "Read your first block.",
  text: "Start a local Anvil node, read a balance and send your first transaction.",
};

/** What a coding agent needs to start: the hero's "Copy agent prompt", with `install` in it. */
export const agentPrompt = (
  install: string,
) => `Use ${pkg.name} (${release.version}) and Effect v4 in this TypeScript project. Read ${SITE_URL}/llms.txt for the documentation index or ${SITE_URL}/llms-full.txt for the full text. Check the installed version before changing dependencies. This package is ESM only.

Install: ${install}

${entries.map((entry) => `${entry.path}: ${entry.title}. ${entry.detail}`).join("\n")}

Describe a contract with Abi.parse or Contract.make, or use Erc20, Erc721, Erc1155 or Erc4626. A call such as { to: token, data: Erc20.balanceOf(owner) } is plain data. Use Call.read for one read and Call.all for a group. Tx.send signs, submits and waits for a successful receipt. Use Effect.gen and yield* to sequence effects, then provide services and run at the boundary. For HTTP, provide Transport.layer and FetchHttpClient.layer. A send also needs a signer. Handle typed failures with Effect.catchTag or Effect.catchReason.

Use Address.make for untrusted input and Address.makeUnsafe only for source constants. Amounts in raw units, gas and block numbers are bigint; chain IDs and nonces are number. Keep secrets in Config.Redacted and never put private keys in source. Use local or simulated providers for tests. Do not send live transactions.`;

/** Each figure of the landing page as Markdown, for the page's Markdown twin. */
export const landingMarkdown: Readonly<Record<string, () => ReadonlyArray<string>>> = {
  Anatomy: () => [
    `Transfer excerpt ([complete setup](${transferGuide})):`,
    "",
    "```ts",
    ...transferCode.split("\n"),
    "```",
    "",
    `\`Effect<${anatomy.map((part) => part.type).join(", ")}>\``,
    "",
    ...anatomy.map((part) => `- **${part.term}**: \`${part.type}\`. ${part.detail}`),
  ],
  Runs: () => [
    "The requests, values and timings in these examples are simulated.",
    "",
    ...runs.flatMap((run) => [
      `### ${run.label}: ${run.title}`,
      "",
      `\`${run.api}\`: ${run.description}`,
      "",
      `\`\`\`ts title="${run.file}"`,
      ...run.code.split("\n"),
      "```",
      "",
      ...run.cues.map(([, step], index) => `${index + 1}. ${step}`),
      "",
      run.done,
      "",
      `[${run.link}](${run.href})`,
      "",
    ]),
  ],
  Entries: () => [
    `Direct dependencies: \`${dependencies[0]}\` (secp256k1 signatures), \`${dependencies[1]}\` (Keccak-256). Peer dependency: \`${peers.join(", ")}\`.`,
    "",
    ...entries.map(
      (entry) =>
        `- [\`${entry.path}\`](${entry.href}), **${entry.title}**: ${entry.detail} (${entry.names})`,
    ),
  ],
  Status: () => [
    `[${release.version}](${release.href}). ${status.notice}`,
    "",
    ...status.tests.map(({ label, targets }) => `- **${label}**: ${targets.join(", ")}`),
    "",
    `[View all clients](${status.clientList})`,
    "",
    "### What’s included",
    "",
    ...status.holds.map((item) => `- ${item}`),
    "",
    "### Current limits",
    "",
    ...status.lacks.map((item) => `- ${item}`),
    "",
    `[Read the limitations](${status.limitations})`,
  ],
  Closing: () => [
    `## ${closing.title}`,
    "",
    closing.text,
    "",
    ...managers.flatMap(({ id, command }) => [`**${id}**`, "", "```sh", command, "```", ""]),
    "[Quick start](/getting-started/quick-start)",
  ],
};
