/** Rainbow, from the Chrome Web Store. */
import { accounts } from "../../suite/chains.ts";
import { type Browser, byTestId, clickAny, type Extension, shows } from "../Extension.ts";
import { type Answer, appUrl, type Ask, json, type Route } from "../Network.ts";

/** What it upgrades an account to (EIP-7702), on every chain it batches on. */
const CALIBUR = "0x612373D7003d694220f7800EeaF8E3924c0951D3";

/**
 * What Rainbow's remote configuration (Firebase) turns on for its users, of what the suite needs:
 * without an answer, it has no EIP-5792. Read on 2026-12-24.
 */
const FLAGS = { BX_eip5792_enabled: "true", BX_delegation_enabled: "true" };

const firebase: Route = ({ host }) => {
  if (host === "firebaseinstallations.googleapis.com")
    return json({
      name: "projects/1/installations/test",
      fid: "test",
      refreshToken: "test",
      authToken: { token: "test", expiresIn: "604800s" },
    });
  if (host === "firebaseremoteconfig.googleapis.com")
    return {
      ...json({ entries: FLAGS, state: "UPDATE", templateVersion: "1" }),
      // Without one, what it was given is not used.
      headers: { etag: "test" },
    };
  return undefined;
};

/** Its word for ether on Ethereum, and the address it gives it on Base. */
const ETHER: Record<number, string> = { 1: "eth", 8453: `0x${"0".repeat(40)}` };

const ether = (chainId: number) => ({
  asset: {
    address: ETHER[chainId],
    chainId,
    name: "Ethereum",
    symbol: "ETH",
    decimals: 18,
    type: "native",
    iconUrl: "",
    network: chainId === 1 ? "mainnet" : "base",
    networks: { [chainId]: { address: ETHER[chainId], decimals: 18 } },
  },
  quantity: "1000000000000000000000",
  value: "1000",
  smallBalance: false,
});

/** Whether an account is upgraded, as its servers read it on the chain. */
const upgraded = async (ask: Ask, chainId: number, address: string) => {
  const { result } = await ask(chainId, "eth_getCode", [address, "latest"]);
  const contract = { address: CALIBUR, name: "Rainbow Calibur" };
  return result === `0xef0100${CALIBUR.slice(2).toLowerCase()}`
    ? { delegationStatus: "DELEGATION_STATUS_RAINBOW_DELEGATED", current: { contract } }
    : {
        delegationStatus: "DELEGATION_STATUS_NOT_DELEGATED",
        updates: { reason: "UPDATE_REASON_RAINBOW_ONBOARDING", latest: contract },
      };
};

/** What its servers say of the token of a chain they do not know. */
const unpriced = (chainId: string) => ({
  name: "",
  symbol: "",
  decimals: 0,
  iconUrl: "",
  colors: { primary: "", fallback: "", shadow: "" },
  networks: { [chainId]: { address: ETHER[8453], decimals: 0 } },
  price: { value: 0, relativeChange24h: 0 },
});

type Asked = { readonly query: URLSearchParams; readonly body: string };

/**
 * Rainbow reads balances, fees, the name of a site and the state of an account from its own
 * servers: these are the answers it cannot do without.
 */
const servers: Record<string, (asked: Asked, ask: Ask) => Promise<Answer>> = {
  // Which accounts of a phrase were used: it takes those.
  "aha.rainbow.me/": async ({ query }) => {
    const asked = query.get("address")!.toLowerCase().split(",");
    const uses = asked.map((address) => [address, accounts.some((one) => one === address)]);
    return json({ data: { addresses: Object.fromEntries(uses) } });
  },
  "addys.p.rainbow.me/v3/summary": async ({ body }) => {
    const { addresses } = JSON.parse(body) as { readonly addresses: ReadonlyArray<string> };
    const summary = {
      native_balance_by_symbol: {},
      num_erc20s: 0,
      last_activity: 0,
      asset_value: 0,
    };
    const all = addresses.map((one) => [one.toLowerCase(), { summary, summary_by_chain: {} }]);
    return json({ data: { addresses: Object.fromEntries(all) } });
  },
  "platform.p.rainbow.me/v1/assets/GetAssetUpdates": async () =>
    json({ result: { mainnet: ether(1), base: ether(8453) }, errors: [] }),
  "platform.p.rainbow.me/v1/transactions/ListTransactions": async () => json({ result: [] }),
  // It waits for its transactions, and so for a batch, with this one.
  "platform.p.rainbow.me/v1/transactions/GetTransactionByHash": async ({ query }, ask) => {
    const chainId = Number(query.get("chainIds"));
    const hash = query.get("hash");
    const { result: receipt } = (await ask(chainId, "eth_getTransactionReceipt", [hash])) as {
      readonly result?: Readonly<Record<string, string>> | null;
    };
    const { result: sent } = (await ask(chainId, "eth_getTransactionByHash", [hash])) as {
      readonly result?: Readonly<Record<string, string>> | null;
    };
    if (!receipt || !sent) return { status: 404, body: "{}" };
    return json({
      result: {
        id: hash,
        hash,
        chainId,
        status: receipt["status"] === "0x1" ? "confirmed" : "failed",
        type: "contract_interaction",
        direction: "out",
        addressFrom: sent["from"],
        addressTo: sent["to"],
        nonce: Number(sent["nonce"]),
        blockNumber: Number(receipt["blockNumber"]),
        blockConfirmations: 1,
        minedAt: Math.floor(Date.now() / 1000),
        changes: [],
        fee: { value: "0", price: 0 },
        meta: { type: "contract_interaction" },
      },
    });
  },
  "platform.p.rainbow.me/v1/wallets/delegation/NetworkStatus": async ({ query }, ask) =>
    json({ result: await upgraded(ask, Number(query.get("chainId")), query.get("address")!) }),
  "platform.p.rainbow.me/v1/wallets/delegation/WalletStatus": async ({ query }, ask) =>
    json({ result: { 8453: await upgraded(ask, 8453, query.get("address")!) } }),
  // It knows nothing of the site, and finds nothing wrong with what it is asked to sign.
  "metadata.p.rainbow.me/v1/graph": async ({ query, body }) => {
    const text = query.get("query") ?? body;
    // A token it has no price for, by its name in the query: Q0, Q1, and so on.
    const prices = [...text.matchAll(/\b(Q\d+): token\(.*?chainID: (\d+)/g)];
    if (prices.length > 0)
      return json({
        data: Object.fromEntries(prices.map(([, name, chain]) => [name, unpriced(chain!)])),
      });
    if (!text.includes("simulateTransactions")) return json({ data: { dApp: null } });
    const simulation = { in: [], out: [], approvals: [], meta: null };
    const scanning = { result: "OK", description: "" };
    return json({
      data: { simulateTransactions: [{ error: null, gas: null, simulation, scanning }] },
    });
  },
};

const fees: Route = async ({ host, path }, ask) => {
  const chain = /^\/meteorology\/v1\/gas\/(\w+)/.exec(path)?.[1];
  if (host !== "metadata.p.rainbow.me" || chain === undefined) return undefined;
  const { result } = await ask(chain === "mainnet" ? 1 : 8453, "eth_gasPrice", []);
  const price = String(BigInt(result as string));
  const tip = "1000000000";
  return json({
    data: {
      baseFeeSuggestion: price,
      baseFeeTrend: 0,
      blocksToConfirmationByBaseFee: { 4: price, 8: price, 40: price, 120: price, 240: price },
      blocksToConfirmationByPriorityFee: { 1: tip, 2: tip, 3: tip, 4: tip },
      confirmationTimeByPriorityFee: { 15: tip, 30: tip, 45: tip, 60: tip },
      currentBaseFee: price,
      maxPriorityFeeSuggestions: { fast: tip, normal: tip, urgent: tip },
      secondsPerNewBlock: 1,
      meta: { blockNumber: 1, provider: "test" },
    },
    meta: { feeType: "eip1559", blockNumber: "1", provider: "test" },
  });
};

const known: Route = async ({ host, path, body }, ask) => {
  const { pathname, searchParams } = new URL(`https://${host}${path}`);
  return servers[`${host}${pathname}`]?.({ query: searchParams, body }, ask);
};

const MENU = "home-page-header-right";

const opened = async ({ context, url }: Browser) => {
  const page = await context.newPage();
  await page.goto(url("popup.html"));
  return page;
};

/** The windows it opened for the requests of a site. */
const prompts = ({ context }: Browser) =>
  context.pages().filter((page) => page.url().includes("popup.html?tabId="));

export const rainbow: Extension = {
  id: "me.rainbow",
  name: "Rainbow",
  // What its users have. The releases on GitHub have no archive since 1.6.3.
  release: {
    version: "1.6.13",
    url: "https://clients2.googleusercontent.com/crx/blobs/AVFY1MNOg8N3jgEl5LU7SxRPpoASkAad6twX6rbnG8jmFtWCiWOzC1fQU_8I5qiA2wmLri_I93Q2qZl37ej2Aq3IpZ9yyzmVhIIsvag_9qFvvncEqeEoKn7VmjqQ2_ZxBLjwAMZSmuXFV8CXLtCWfvuX7Y6GrbXNAL3gsw/OPFGELMCMBIAJAMEPNMLOIJBPOLEIAMA_1_6_13_0.crx",
    sha256: "e7273b005dadcf97522815929a39af44f1370390f2df9bdb4a5568e26a31d2cb",
  },
  nodeOf: (host, path) =>
    host === "rpc.rainbow.me" ? Number(/^\/v1\/(\d+)\//.exec(path)?.[1]) : undefined,
  routes: [firebase, fees, known],
  contracts: [
    {
      address: CALIBUR,
      sha256: "d8c5096e0388976ae066ffe82093a5b9f2817db6f05d906bfd2cfaab891b47c0",
    },
  ],
  differs: {
    permissions: {
      because:
        "It has no method to read them. Given its permission back, it disconnects the page, and answers -32603 all the same.",
      facts: { held: "RpcError MethodNotSupported", revoked: "RpcError InternalError" },
    },
    transaction: {
      because:
        "It estimates what it is about to send, and does not send what reverts: it says so to its user, who can only refuse.",
      facts: { reverts: "SignerRejected" },
    },
    capabilities: {
      because: "The first batch asks the user to upgrade their account.",
      facts: { atomic: "ready" },
    },
    batchReverts: {
      because:
        "It estimates a batch too, and does not send one that reverts: its user can only refuse.",
      facts: { ended: "SignerRejected" },
    },
    elsewhere: {
      because: "It batches on the chains it has a contract on, and on no other.",
      facts: { signatures: 2 },
    },
    locked: {
      because:
        "It answers for its account while it is locked, and a request to sign waits for the password.",
      facts: {
        state: "connected",
        planned: "1 signatures",
        whileLocked: "waits",
        unlocked: "signed",
      },
    },
    lockedReturn: {
      because: "It answers for its account while it is locked.",
      facts: { comesBack: "connected" },
    },
    late: {
      because:
        "It sends a transaction on the chain it is on when the user approves, whatever chain the transaction names.",
      facts: { sent: "sent on the other chain" },
    },
    answers: {
      because:
        "It asks its user to sign for an account it does not hold. The id of a batch is a hash. It does not read the chain of a transaction, and sends it on the chain it is on.",
      facts: {
        transactionElsewhere: "sent on the first chain",
        anotherAccount: "refused: 4001",
        typedElsewhere: "refused: -32600",
        unknownChain: "refused: -32600",
        unknownMethod: "refused: -32004",
        sendCalls: "{ id: 32 bytes }",
        callsStatus:
          "{ atomic: true, chainId: hex, id: 32 bytes, receipts: [{ blockHash: 32 bytes, blockNumber: hex, gasUsed: hex, logs: [], status: hex, transactionHash: 32 bytes }], status: number, version: string }",
      },
    },
  },
  setUp: async ({ context, url }, phrase, password) => {
    const page = await context.newPage();
    await page.goto(url("popup.html#/welcome"));
    await byTestId(page, "import-wallet-button").click();
    await byTestId(page, "import-wallet-option").click();
    await byTestId(page, "import-via-seed-option").click();
    for (const [index, word] of phrase.split(" ").entries())
      await byTestId(page, `secret-input-${index + 1}`).fill(word);
    await byTestId(page, "import-wallets-button").click();
    await byTestId(page, "add-wallets-button").click();
    await byTestId(page, "password-input").fill(password);
    await byTestId(page, "confirm-password-input").fill(password);
    await byTestId(page, "set-password-button").click();
    await page.getByText("Rainbow is ready to use").waitFor();
  },
  hands: (browser) => ({
    unlock: async (password) => {
      const page = await opened(browser);
      await byTestId(page, "password-input").fill(password);
      await byTestId(page, "unlock-button").click();
      // It opens on the request that waited for the password, when there is one.
      await byTestId(page, "password-input").waitFor({ state: "hidden" });
      await page.close();
    },
    lock: async () => {
      const page = await opened(browser);
      await byTestId(page, MENU).click();
      await byTestId(page, "lock").click();
      await byTestId(page, "password-input").waitFor();
      await page.close();
    },
    // Another account is given to the site in front by a second click, on what it offers for a
    // few seconds when the account changes: missed, the account is changed again.
    pick: async (index) => {
      const site = browser.context.pages().find((one) => one.url() === appUrl);
      const page = await opened(browser);
      await site?.bringToFront();
      await page.reload();
      const change = async (to: number) => {
        await byTestId(page, "account-name").click();
        await byTestId(page, `wallet-account-${to + 1}`).click();
      };
      const offer = page.locator(
        '[data-testid="nudge-sheet-connect"], [data-testid="nudge-banner-connect"]',
      );
      const taken = () =>
        offer
          .first()
          .click({ timeout: 3_000 })
          .then(
            () => true,
            () => false,
          );
      await change(index);
      for (let left = 3; !(await taken()); left--) {
        if (left === 0) throw new Error("Rainbow did not offer its account to the site");
        await change(1 - index);
        await change(index);
      }
      await page.close();
    },
    // It closes its window once the last request is answered, and drops every request of the site
    // then: one that comes in between is lost, and never answered. An app that goes on at once
    // meets it from time to time, and no test can count on it.
    settled: async () => {
      const closing = prompts(browser).map((page) =>
        page.waitForEvent("close", { timeout: 3_000 }).catch(() => undefined),
      );
      await Promise.all(closing);
      // Answered after its worker has heard of the closing.
      await browser.context.serviceWorkers()[0]?.evaluate("chrome.windows.getAll()");
    },
    answer: async (answer) => {
      for (const page of prompts(browser)) {
        // What it could not send, it says in an alert, and the request stays.
        const ok = page.getByRole("button", { name: "Ok", exact: true });
        if (await ok.isVisible()) {
          // Signed before the fee it shows has reached its background, a batch fails there with no
          // reason of its own: it is signed again. Its button closes the alert alone, where Escape
          // refuses the request under it too.
          if (await page.getByText("Internal server error", { exact: true }).isVisible()) {
            await ok.click({ timeout: 2_000 });
            continue;
          }
          // All that is left to do is to refuse it. The text can be longer than the window, its
          // button out of reach: a key closes it.
          await page.keyboard.press("Escape");
          await clickAny(page, ["reject-request-button"]);
          continue;
        }
        // A request that comes while the window of the one before closes is not shown in it. It is
        // once the window is opened again, at the address it had before it went to its home.
        if (await byTestId(page, MENU).isVisible()) {
          await page.goto(page.url().replace(/#.*/, ""));
          await shows(byTestId(page, "accept-request-button"), 2_000);
          continue;
        }
        await clickAny(page, [
          answer === "yes" ? "accept-request-button" : "reject-request-button",
        ]);
      }
    },
  }),
};
