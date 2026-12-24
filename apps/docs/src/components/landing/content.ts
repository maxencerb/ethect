import pkg from "@ethect/core/package.json" with { type: "json" };

import { REPO_URL } from "../../../site.mjs";
import { runs } from "./examples.ts";

export const release = { version: `v${pkg.version}`, href: `${REPO_URL}/releases` };
export const dependencies = Object.keys(pkg.dependencies);
export const peers = Object.keys(pkg.peerDependencies);

const tag = pkg.version.split("-")[1]?.split(".")[0];
const spec = tag ? `${pkg.name}@${tag}` : pkg.name;
const packages = [spec, ...peers];

export const managers = ["bun", "npm", "pnpm", "yarn", "deno"].map((id) => {
  const action = id === "npm" ? "install" : "add";
  const names = id === "deno" ? packages.map((name) => `npm:${name}`) : packages;
  return { id, command: [id, action, ...names].join(" ") };
});

const call = "Erc20(USDC).transfer(to, amount)";
const prepare = { text: call, phases: "Prepare" };

export const transfers = [
  {
    file: "transfer-steps.ts",
    title: "Step by step",
    result: "ReadonlyArray<Receipt>",
    body: `  const pending = yield* ${call}.pipe(Tx.submit);
  return yield* Tx.wait(pending);`,
    highlights: [
      prepare,
      { text: "Tx.submit", phases: "Sign Send" },
      { text: "Tx.wait(pending)", phases: "Receipt" },
    ],
  },
  {
    file: "transfer-send.ts",
    title: "Send and wait with Tx.send",
    result: "Receipt",
    body: `  return yield* ${call}.pipe(Tx.send);`,
    highlights: [prepare, { text: "Tx.send", phases: "Sign Send Receipt" }],
  },
].map(({ body, ...form }) => ({
  ...form,
  code: `const transfer = Effect.gen(function* () {
${body}
});`,
}));

export const transferGuide = "/guides/write-contract/";

export const anatomy = [
  {
    type: "Receipt",
    term: "What comes back",
    detail:
      "The program with `Tx.send` returns one receipt. Its `blockNumber` tells you which block included the transfer.",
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
    href: "/reference/contract/",
  },
  {
    path: `${pkg.name}/rpc`,
    title: "JSON-RPC",
    detail: "Call a node or wallet method directly with typed inputs and results.",
    names: "161 methods · 5 subscriptions",
    href: "/rpc/",
  },
  {
    path: `${pkg.name}/chains`,
    title: "Chains",
    detail: "Look up a chain’s endpoints, block time and Multicall3 address.",
    names: "mainnet · base · optimism · anvil",
    href: "/reference/chains/",
  },
  {
    path: `${pkg.name}/coinbase`,
    title: "Coinbase Wallet",
    detail: "Let a user connect and sign with a passkey, in a popup. There is nothing to install.",
    names: "CoinbaseWallet · Popup",
    href: "/reference/coinbase/",
  },
  {
    path: `${pkg.name}/ens`,
    title: "ENS",
    detail:
      "Resolve a name, look up an address or fetch an avatar. A missing record gives an empty Option.",
    names: "Ens",
    href: "/reference/ens/",
  },
  {
    path: `${pkg.name}/mnemonic`,
    title: "Seed phrases",
    detail: "Make a phrase, check one a user types, and send from its accounts.",
    names: "Mnemonic · english · nine more word lists",
    href: "/reference/mnemonic/",
  },
  {
    path: `${pkg.name}/op-stack`,
    title: "OP Stack",
    detail:
      "Bridge between Ethereum and Base, OP Mainnet or Unichain, and know what a transaction costs there.",
    names: "Deposit · Withdrawal · Fee",
    href: "/reference/op-stack/",
  },
  {
    path: `${pkg.name}/safe`,
    title: "Safe accounts",
    detail: "Open your app inside Safe{Wallet}, and show who has signed what it submitted.",
    names: "SafeApp · Safe",
    href: "/reference/safe/",
  },
  {
    path: `${pkg.name}/siwe`,
    title: "Sign in with Ethereum",
    detail: "Have a wallet sign the message in the browser, and verify it on your server.",
    names: "Siwe · Recap",
    href: "/reference/siwe/",
  },
  {
    path: `${pkg.name}/testing`,
    title: "Test tools",
    detail: "Run a program on a local node or test it with a mock provider, wallet or signer.",
    names: "AnvilNode · MockProvider · TestWallet · TestSafe",
    href: "/reference/testing/",
  },
  {
    path: `${pkg.name}/experimental`,
    title: "Experimental",
    detail:
      "Send several calls as one transaction, all or nothing. Not on mainnet yet: runs on test builds of three clients.",
    names: "FrameSigner · FrameTx · Frame · Prover",
    href: "/guides/frame-transactions/",
  },
] as const;

export const status = {
  notice: "The API is in alpha and can change between releases.",
  clientList: "/rpc/#clients-it-has-been-run-against",
  limitations: "/getting-started/why-ethect/#what-it-does-not-have",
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
    "Not every chain ships with the package. Define another with Chain.make.",
    "No automatic retries. Apply a retry policy to the reads that need one.",
  ],
} as const;

export const closing = {
  title: "Read your first block.",
  text: "Start a local Anvil node, read a balance and send your first transaction.",
};

export const agentPrompt = (
  site: string,
) => `Use ${pkg.name} (${release.version}) and Effect v4 in this TypeScript project. Read ${site}/llms.txt for the documentation index or ${site}/llms-full.txt for the full text. Check the installed version before changing dependencies. This package is ESM only.

Install: ${managers[0].command}

${entries.map((entry) => `${entry.path}: ${entry.title}. ${entry.detail}`).join("\n")}

Describe a contract with Abi.parse or Contract.make, or use Erc20, Erc721, Erc1155, Erc4626 or Erc2612. Put a contract at an address with Erc20(token). A view call such as Erc20(token).balanceOf(owner) is an effect: run it with yield*. Use Call.all to read a group in one request. A write call such as Erc20(token).transfer(to, amount) is data: Tx.send signs, submits and waits for a successful receipt. Pipe read options such as Call.block(n) and send options such as Tx.confirmations("safe") around a program. Use Effect.gen and yield* to sequence effects, then provide services and run at the boundary. For HTTP, provide Transport.layer and FetchHttpClient.layer: it gives the transport and the reader that batches. A send also needs a signer. Handle typed failures with Effect.catchTag or Effect.catchReason.

Use Address.make for untrusted input and Address.makeUnsafe only for source constants. Amounts in raw units, gas and block numbers are bigint; chain IDs and nonces are number. Keep secrets in Config.Redacted and never put private keys in source. Use local or simulated providers for tests. Do not send live transactions.`;

export const landingMarkdown: Record<string, () => string[]> = {
  Anatomy: () => [
    `Two ways to transfer USDC ([complete setup](${transferGuide})):`,
    "",
    ...transfers.flatMap(({ title, result, code }) => [
      `${title}. The effect returns \`${result}\`.`,
      "",
      "```ts",
      code,
      "```",
      "",
    ]),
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
    `Direct dependencies: \`${dependencies[0]}\` (secp256k1 signatures), \`${dependencies[1]}\` (hashes). Peer dependency: \`${peers.join(", ")}\`.`,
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
    "[Quick start](/getting-started/quick-start/)",
  ],
};
