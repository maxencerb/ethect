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

export const transferGuide = "/guides/transactions/";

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

export const wallet = {
  intro:
    "Choose your wallets and networks in `wallet.ts`. Load it once and put the tag anywhere on your page.",
  code: `<ethect-wallet></ethect-wallet>
<script type="module" src="/src/wallet.ts"></script>`,
  demo: "https://connect.ethect.dev",
  guides: [
    { title: "Set up the HTML tag", href: "/ui/guides/button/", icon: "code" },
    { title: "Use the components in effect/ui", href: "/ui/guides/components/", icon: "layers" },
    { title: "Write your own component", href: "/ui/guides/your-own/", icon: "wallet" },
  ],
} as const;

/** What a visitor comes to build, each with the guide that builds it. */
export const starts = [
  {
    title: "Connect a phone",
    detail: "Show a code, and let a wallet on a phone scan it with WalletConnect.",
    href: "/walletconnect/guides/connect/",
  },
  {
    title: "Sign users in",
    detail: "Have the wallet sign a message, and check it on your server.",
    href: "/guides/sign-in/",
  },
  {
    title: "Send a transaction",
    detail: "Send a token from a script or from a button, and know when it has arrived.",
    href: "/guides/transactions/",
  },
  {
    title: "Send from a Safe",
    detail: "Propose to a multisig, collect the signatures of its owners, and execute.",
    href: "/guides/send-from-a-safe/",
  },
  {
    title: "Pay the gas of your users",
    detail: "Open an account with a finger or a face, and let a person with no ETH pay.",
    href: "/guides/smart-accounts/",
  },
  {
    title: "Bridge to an L2",
    detail: "Deposit to Base, OP Mainnet or Unichain, and withdraw to Ethereum.",
    href: "/guides/bridge/",
  },
] as const;

/**
 * What the package does not have, and what to do about it. The one list: the home page and
 * `getting-started/why-ethect` both show it. `so` is Markdown, of links and code spans alone.
 */
export const limits = [
  {
    what: "Hooks for React",
    so: "They are a few lines you keep: see [the setup](/guides/wallet-selection/#3-wire-it) of the wallet picker. The [wallet button](/ui/guides/button/) is ready for React.",
  },
  {
    what: "Connectors for the SDK of a wallet",
    so: "[`Wallets.of`](/reference/wallets/#of) takes a provider you built.",
  },
  {
    what: "Every chain",
    so: "[`@ethect/core/chains`](/reference/chains/) has more than seventy. Any other is a [`Chain`](/reference/chain/) you write, with the URL of its node.",
  },
  {
    what: "ZKsync transactions, and messages between two OP Stack chains",
    so: "Neither has a function here.",
  },
] as const;

const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

/** The links and code spans of a line of Markdown, as HTML. */
export const inlineHtml = (markdown: string) =>
  escapeHtml(markdown)
    .replace(/`([^`]+)`/g, '<code dir="auto">$1</code>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');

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
    names: "170 methods · 5 subscriptions",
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
    path: `${pkg.name}/erc4337`,
    title: "Smart accounts",
    detail: "Open an account with a passkey, and pay the gas of your users.",
    names: "SmartAccount · Bundler · Paymaster · Passkey",
    href: "/reference/erc4337/",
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
    detail: "Send from a multisig, collect its signatures, or open your app inside Safe{Wallet}.",
    names: "Safe · SafeQueue · SafeApp",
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
    path: "@ethect/walletconnect",
    title: "WalletConnect",
    detail:
      "Let a wallet on a phone connect to your page. A package of its own, installed beside core.",
    names: "WalletConnect · Wallet · Relay",
    href: "/walletconnect/",
  },
  {
    path: "@ethect/ui",
    title: "The wallet button",
    detail:
      "Connect a wallet and change network from one button, on any page. A package of its own, installed beside core.",
    names: "WalletUi · WalletButton · WalletList",
    href: "/ui/",
  },
] as const;

export const status = {
  notice: "The API is in alpha and can change between releases.",
  clientList: "/rpc/#clients-it-has-been-run-against",
  tests: [
    { label: "Local test suite", icon: "code", targets: ["Anvil"] },
    {
      label: "JSON-RPC reads",
      icon: "layers",
      targets: ["Geth", "reth", "Erigon", "Nethermind"],
    },
    {
      label: "Wallets",
      icon: "shield",
      targets: ["MetaMask", "Rabby", "Rainbow", "Ambire"],
    },
  ],
  holds: [
    "Define a contract from its ABI or typed function, event and error signatures.",
    "Batch compatible reads into a single multicall at one block.",
    "Sign with a key or a wallet. A wallet that batches can show one prompt for several calls.",
    "Match failures by tag, including a contract’s own errors. Keep keys and private URLs in Redacted values.",
  ],
} as const;

export const closing = {
  title: "Read your first balance.",
  text: "Read it from Ethereum in two minutes, then send a transaction on a node of your own.",
};

export const agentPrompt = (
  site: string,
) => `Use ${pkg.name} (${release.version}) and Effect v4 in this TypeScript project. This package is ESM only.

Install: ${managers[0].command}

Then read node_modules/${pkg.name}/AGENTS.md before you write code. It is for the installed version: whole programs to start from, what does not compile, what is dangerous, and which page of node_modules/${pkg.name}/docs to read for the rest. Trust it over what you remember. With no node_modules, ${site}/llms.txt is the index of the same pages, and ${site}/llms-full.txt has their full text.

${entries.map((entry) => `${entry.path}: ${entry.title}. ${entry.detail}`).join("\n")}

Describe a contract with Abi.parse or Contract.make, or use Erc20, Erc721, Erc1155, Erc6909 or Erc4626. Put a contract at an address with Erc20(token). A view call such as Erc20(token).balanceOf(owner) is an effect: run it with yield*. Use Call.all to read a group in one request. A write call such as Erc20(token).transfer(to, amount) is data: Tx.send signs, submits and waits for a successful receipt. Pipe read options such as Call.block(n) and send options such as Tx.confirmations("safe") around a program. Use Effect.gen and yield* to sequence effects, then provide services and run at the boundary. For HTTP, provide Transport.layer(mainnet.pipe(Transport.http(url))) and FetchHttpClient.layer: it gives the transport and the reader that batches. With no URL, Transport.http() asks the node that the chain names: a public one, to try. A chain alone does not compile. A send also needs a signer. Handle typed failures with Effect.catchTag or Effect.catchReason.

Use Address.make for untrusted input and Address.makeUnsafe only for source constants. Amounts in raw units, gas and block numbers are bigint; chain IDs and nonces are number. Read a URL and a key with Transport.httpConfig(Config.Redacted("RPC_URL")) and Signer.privateKeyConfig(Config.Redacted("PRIVATE_KEY")). Keep secrets in Config.Redacted and never put private keys in source. Use local or simulated providers for tests. Do not send live transactions.`;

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
  Wallet: () => [
    "[`@ethect/ui`](/ui/)",
    "",
    wallet.intro,
    "",
    "```html",
    ...wallet.code.split("\n"),
    "```",
    "",
    ...wallet.guides.map(({ title, href }) => `- [${title}](${href})`),
    "",
    `[Try the live demo](${wallet.demo})`,
  ],
  Starts: () => starts.map(({ title, detail, href }) => `- [${title}](${href}): ${detail}`),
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
    "### What it does not have",
    "",
    ...limits.map(({ what, so }) => `- **${what}.** ${so}`),
  ],
  Limits: () => [
    "| Not there | So |",
    "| --- | --- |",
    ...limits.map(({ what, so }) => `| ${what} | ${so} |`),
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
