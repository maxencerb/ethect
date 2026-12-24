// The three plain-text outputs for LLMs, assembled from the same per-page Markdown the `.md`
// endpoint serves (`page-markdown.ts`): `/llms.txt` indexes every page, `/llms-full.txt` holds
// every page, `/llms-small.txt` holds everything but the per-function reference. Pages follow
// the sidebar order. Building them from the raw MDX costs a few milliseconds; rendering every
// page to HTML and converting it back took a third of the site build.
import { getCollection, type CollectionEntry } from "astro:content";

import { sidebar } from "../../sidebar.mjs";
import { NPM_URL, PACKAGE_NAME, REPO_URL, SITE_TITLE, SITE_URL } from "../../site.mjs";
import { markdownPath, pageToMarkdown } from "./page-markdown.ts";

const SUMMARY =
  "A viem alternative built on Effect v4, with a near zero-dependency state of mind: contracts, calls, transactions, events and wallets, on transports that are layers. Underneath, every Ethereum JSON-RPC method is a typed function. Errors are values: no effect throws.";

const DETAILS = `${SITE_TITLE} (\`${PACKAGE_NAME}\`) has one entry point per part of the library. \`${PACKAGE_NAME}\` holds the main APIs: Abi, Fn, Err, Ev and Contract define a contract, Erc20, Erc721, Erc1155, Erc4626 and Erc2612 are built in, Deploy puts it on a chain, Permit approves with a signature, TypedData declares what is signed, Call reads it, Tx sends transactions, Signer signs with a key or a wallet, Signature checks what was signed, Transaction reads and writes the bytes of a transaction, Delegation has an account run the code of a contract (EIP-7702), which batches the calls of a key, Blob writes, proves and reads blobs (EIP-4844), Wallets and Connection are for a browser. It also holds what every program uses: the transports (a transport is said for a chain, as in mainnet.pipe(Transport.http(url)), and Transport.layer makes its Layer), the tagged errors and the primitives (Amount, Address, Hex, Hash, Quantity). \`${PACKAGE_NAME}/rpc\` is the low-level JSON-RPC layer: the eth, anvil, evm, txpool, debug, net, web3, wallet, bundler and paymaster methods as functions that return an Effect, checked by Schema in both directions, with the wire types. \`${PACKAGE_NAME}/chains\` holds more than thirty chains as plain data: mainnet, base, optimism, unichain, arbitrum, polygon, bsc, avalanche, gnosis, linea, scroll, celo, monad and others, with testnets and anvil. \`${PACKAGE_NAME}/coinbase\` is Coinbase Wallet with a passkey, in a popup. \`${PACKAGE_NAME}/ens\` is for ENS names. \`${PACKAGE_NAME}/erc4337\` is for smart accounts: SmartAccount.signer makes one the signer of a program, Bundler and Paymaster are layers given a URL as a node is, and Passkey owns an account in a browser. \`${PACKAGE_NAME}/mnemonic\` is for seed phrases (BIP-39, BIP-32): Mnemonic makes one, checks one and gives its accounts as a signer, and each word list is an import of its own, \`${PACKAGE_NAME}/mnemonic/english\`. \`${PACKAGE_NAME}/op-stack\` is for Base, OP Mainnet, Unichain and the other chains of the OP Stack: Deposit, Withdrawal and Fee. \`${PACKAGE_NAME}/safe\` is for Safe accounts: Safe makes one the signer of a program, SafeQueue holds the transactions that wait for its owners, and SafeApp connects an app to the Safe{Wallet} page it is opened in, and says which owners have signed. \`${PACKAGE_NAME}/siwe\` is Sign in with Ethereum: Siwe has a wallet sign the message in a browser and verifies it on a server, Recap says what a sign-in grants. \`${PACKAGE_NAME}/testing\` holds the test tools: AnvilNode, MockProvider, TestWallet, TestSafe, TestCoinbase, TestSigner, TestBundler and TestPasskey. \`${PACKAGE_NAME}/experimental\` holds frame transactions (EIP-8141), which no mainnet runs yet and which can change in any release. \`@ethect/walletconnect\` is a package of its own: WalletConnect connects the wallet of a phone with a code to scan, with no WalletConnect SDK, Wallet (\`@ethect/walletconnect/wallet\`) makes a wallet that any app with a WalletConnect button can connect to, Relay is what carries the messages, and RelayServer (\`@ethect/walletconnect/server\`) is a relay to run yourself, for tests or for an app and a wallet that are both yours. There is no React package.`;

const LINKS = [
  { label: "GitHub repository", url: REPO_URL },
  { label: "npm package", url: NPM_URL },
];

type Page = CollectionEntry<"docs">;

interface Group {
  label: string;
  slugs: string[];
}

/** Every page slug under a sidebar entry, in order (sub-groups are flattened). */
function slugsOf(item: unknown): string[] {
  if (typeof item !== "object" || item === null) return [];
  if ("slug" in item && typeof item.slug === "string") return [item.slug];
  if ("items" in item && Array.isArray(item.items)) return item.items.flatMap(slugsOf);
  return [];
}

/** The name of a group in the index: its label, with the API it documents when it has one. */
const nameOf = (group: { label: string }): string =>
  "badge" in group && typeof group.badge === "string"
    ? `${group.label} (${group.badge})`
    : group.label;

const isGroup = (item: unknown): item is { label: string; items: unknown[] } =>
  typeof item === "object" &&
  item !== null &&
  "label" in item &&
  typeof item.label === "string" &&
  "items" in item &&
  Array.isArray(item.items);

/**
 * The sections of the index, with the pages each one holds: a top-level sidebar group, and
 * for a group made of groups (the JSON-RPC layer) one section per group inside it, named
 * after both ("JSON-RPC: Eth").
 */
function sidebarGroups(): Group[] {
  const groups: Group[] = [];
  for (const group of sidebar) {
    if (!isGroup(group)) continue;
    const items: unknown[] = group.items;
    const own = items.filter((item) => !isGroup(item));
    if (own.length > 0) groups.push({ label: group.label, slugs: own.flatMap(slugsOf) });
    for (const inner of items.filter(isGroup)) {
      groups.push({ label: `${group.label}: ${nameOf(inner)}`, slugs: slugsOf(inner) });
    }
  }
  return groups;
}

async function pagesBySlug(): Promise<Map<string, Page>> {
  return new Map((await getCollection("docs")).map((page) => [page.id, page]));
}

function pageOf(pages: Map<string, Page>, slug: string): Page {
  const page = pages.get(slug);
  if (page === undefined) throw new Error(`llms: no page for the sidebar slug "${slug}"`);
  return page;
}

function markdownOf(page: Page, origin: string): string {
  const { title, description, hero } = page.data;
  return pageToMarkdown({ id: page.id, body: page.body, title, description, hero }, origin);
}

const textResponse = (text: string) =>
  new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });

/** `/llms.txt`: what the library is, then one link per page to its Markdown rendition. */
export async function llmsIndex(origin: string): Promise<Response> {
  const pages = await pagesBySlug();
  const sections = sidebarGroups().map(({ label, slugs }) => {
    const lines = slugs.map((slug) => {
      const { title, description } = pageOf(pages, slug).data;
      return `- [${title}](${origin}${markdownPath(slug)}): ${description ?? ""}`;
    });
    return `## ${label}\n\n${lines.join("\n")}`;
  });
  return textResponse(
    [
      `# ${SITE_TITLE}`,
      `> ${SUMMARY}`,
      DETAILS,
      "Every documentation page is also served as plain Markdown: append `.md` to its path without the trailing slash (`/rpc/eth/get-balance/` is `/rpc/eth/get-balance.md`; the landing page is `/index.md`).",
      ...sections,
      "## Documentation sets",
      [
        `- [Complete documentation](${origin}/llms-full.txt): every page in one file`,
        `- [Guides only](${origin}/llms-small.txt): the introduction, guides and concepts, and the guides of the JSON-RPC layer, without the reference`,
      ].join("\n"),
      "## Optional",
      LINKS.map(({ label, url }) => `- [${label}](${url})`).join("\n"),
    ].join("\n\n") + "\n",
  );
}

/**
 * `/llms-full.txt` and `/llms-small.txt`: the pages themselves, one after the other, each
 * opening with its level-1 title. `include` selects pages by slug.
 */
export async function llmsDocument(
  origin: string,
  intro: string,
  include: (slug: string) => boolean = () => true,
): Promise<Response> {
  const pages = await pagesBySlug();
  const slugs = sidebarGroups()
    .flatMap((group) => group.slugs)
    .filter(include);
  const documents = slugs.map((slug) => markdownOf(pageOf(pages, slug), origin));
  return textResponse(
    [`${intro} The page index is at ${origin}/llms.txt.\n`, ...documents].join("\n"),
  );
}

/** The site origin without a trailing slash. */
export function originOf(site: URL | undefined): string {
  return (site?.href ?? SITE_URL).replace(/\/$/, "");
}
