/** Rabby, from the archive of its release. */
import type { Page } from "playwright";
import type { Browser, Extension } from "../Extension.ts";
import { type Answer, type Ask, json, nodeUrl, type Route } from "../Network.ts";

/** The chains of the test, as Rabby's servers name them. */
const CHAINS: Record<string, number> = { eth: 1, base: 8453 };

const hex = (value: unknown) => Number(BigInt(String(value)));

const levels = async (ask: Ask, chainId: number) => {
  const { result } = await ask(chainId, "eth_gasPrice", []);
  const price = hex(result);
  return ["slow", "normal", "fast", "custom"].map((level) => ({
    level,
    price,
    priority_price: 1_000_000_000,
    base_fee: price,
    front_tx_count: 0,
    estimated_seconds: 1,
  }));
};

const native = (chain: string) => ({
  id: chain,
  chain,
  symbol: "ETH",
  display_symbol: null,
  optimized_symbol: "ETH",
  name: "ETH",
  decimals: 18,
  logo_url: "",
  price: 1,
  amount: 1000,
  raw_amount: "1000000000000000000000",
  is_core: true,
  is_verified: true,
  is_wallet: true,
});

const NOTHING = {
  success: true,
  send_token_list: [],
  receive_token_list: [],
  send_nft_list: [],
  receive_nft_list: [],
  usd_value_change: 0,
};

/**
 * Rabby reads, prices, tries and sends a transaction with its own servers: these are the answers
 * it cannot do without, made from the chains of the test.
 */
const servers: Record<string, (body: any, ask: Ask, query: URLSearchParams) => Promise<Answer>> = {
  "/v1/engine/origin/popularity_level": async () => json({ level: "high" }),
  "/v1/engine/origin/third_party_collect_list": async () =>
    json({ collect_list: [{ name: "Test list", logo_url: "" }] }),
  "/v1/engine/origin/is_scam": async () => json({ is_scam: false }),
  "/v1/engine/origin/is_verified": async () => json({ is_verified: true }),
  // The nodes it reads from, and sends signed transactions to.
  "/v1/chainrpc": async () =>
    json({
      status: "ok",
      rpcs: Object.entries(CHAINS).map(([chainId, id]) => ({
        chainId,
        rpcUrl: [nodeUrl(id)],
        txPushToRPC: true,
      })),
    }),
  // It reads nothing in what it is asked to sign, and shows it as it is.
  "/v1/engine/action/parse_text": async () => json({ action: null, log_id: "1" }),
  "/v1/engine/action/parse_typed_data": async () => json({ action: null, log_id: "1" }),
  "/v1/engine/action/parse_common": async () =>
    json({
      input_type: "typed_data",
      output_type: "typed_data",
      action: null,
      contract_call_data: null,
      pre_exec_result: null,
      log_id: "1",
    }),
  "/v1/engine/action/parse_tx": async () =>
    json({ action: { type: null, data: null }, contract_call: null, log_id: "1" }),
  "/v1/engine/addr/is_blocked": async () => json({ is_blocked: false }),
  "/v1/wallet/eth_rpc": async ({ chain_id, method, params }, ask) =>
    json(await ask(CHAINS[chain_id]!, method, params)),
  "/v1/wallet/gas_market": async (_, ask, query) =>
    json(await levels(ask, CHAINS[query.get("chain_id")!]!)),
  "/v2/wallet/gas_market": async ({ chain_id }, ask) => json(await levels(ask, CHAINS[chain_id]!)),
  "/v1/wallet/pre_exec_tx": async ({ tx }, ask) => {
    const { from, to, value, data } = tx;
    const tried = await ask(tx.chainId, "eth_estimateGas", [{ from, to, value, data }]);
    const nonce = await ask(tx.chainId, "eth_getTransactionCount", [from, "latest"]);
    const success = tried.error === undefined;
    const error = success ? null : { code: 3, msg: "execution reverted" };
    const gas = success ? hex(tried.result) : 0;
    const chain = tx.chainId === 1 ? "eth" : "base";
    return json({
      pre_exec_version: "v2",
      balance_change: NOTHING,
      gas: { success, error, gas_used: gas, gas_ratio: 1, gas_limit: gas, estimated_gas_used: gas },
      native_token: native(chain),
      pre_exec: { success, error },
      trace_id: "1",
      recommend: { gas: tried.result ?? "0x0", nonce: nonce.result },
      support_balance_change: true,
    });
  },
};

const route: Route = async ({ host, path, body }, ask) => {
  const { pathname, searchParams } = new URL(`https://${host}${path}`);
  const answer = host === "api.rabby.io" ? servers[pathname] : undefined;
  return answer?.(body === "" ? undefined : JSON.parse(body), ask, searchParams);
};

const ACCOUNT = "Seed Phrase 1 #";

const NO_BATCH = "It has no EIP-5792: the user signs each call.";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const opened = async ({ context, url }: Browser) => {
  const page = await context.newPage();
  await page.goto(url("popup.html"));
  return page;
};

const pick = async (browser: Browser, index: 0 | 1) => {
  const page = await opened(browser);
  await page.getByText(ACCOUNT).first().click();
  // The first line is the account in use, and the list is under it.
  await page
    .getByText(`${ACCOUNT}${index + 1}`, { exact: true })
    .last()
    .click();
  await page.waitForURL("**/dashboard");
  await page.close();
};

export const rabby: Extension = {
  id: "io.rabby",
  name: "Rabby Wallet",
  release: {
    version: "0.94.21",
    url: "https://github.com/RabbyHub/Rabby/releases/download/v0.94.21/Rabby_v0.94.21.zip",
    sha256: "4013964884b438e52b4abea4128140377b82967b9fd0180e7a184db1310da8dd",
  },
  nodeOf: () => undefined,
  routes: [route],
  differs: {
    discovery: {
      because:
        "The object it leaves in `window.ethereum` is not the one it announces: a page that shows both lists it twice.",
      facts: { listed: 2 },
    },
    capabilities: {
      because: NO_BATCH,
      facts: { atomic: "unsupported", names: [], everyChain: false },
    },
    batch: { because: NO_BATCH, facts: { signatures: 2 } },
    atomic: { because: NO_BATCH, facts: { ended: "TxUnsupported atomic" } },
    batchReverts: { because: NO_BATCH, facts: { approvalKept: true } },
    batchReload: { because: NO_BATCH, facts: { kept: "Transactions" } },
    unknownBatch: { because: NO_BATCH, facts: { ended: "SignerError Unknown" } },
    elsewhere: { because: NO_BATCH, facts: { signatures: 2 } },
    answers: {
      because:
        "It has no method of EIP-5792. A chain it does not know is -32603, with the 4902 inside, and an account it does not hold is -32602.",
      facts: {
        anotherAccount: "refused: -32602",
        unknownChain: "refused: -32603",
        unknownMethod: "refused: -32601",
        sendCalls: "refused",
        callsStatus: "refused: -32601",
        unknownBatch: "refused: -32601",
        batchElsewhere: "refused: -32601",
        unknownCapability: "refused: -32601",
      },
    },
  },
  setUp: async (browser, phrase, password) => {
    const page = await browser.context.newPage();
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.goto(browser.url("index.html#/new-user/import/seed-or-key"));
    // A phrase put in the first box fills them all, a moment later.
    await page.locator("input").first().fill(phrase);
    await page.waitForFunction(() => {
      const boxes = [...document.querySelectorAll("input")];
      return boxes.length === 12 && boxes.every((box) => box.value !== "" && !/ /.test(box.value));
    });
    await button(page, "Next").click();
    const passwords = page.locator("input[type=password]");
    await page.getByPlaceholder("Confirm Password").waitFor();
    for (const field of await passwords.all()) await field.fill(password);
    await button(page, "Confirm").click();
    await page.getByText("Wallet is Ready to Use").waitFor();
    // Its first account is in: the second is ticked in the list of the phrase's accounts.
    await page.goto(
      browser.url("index.html#/import/select-address?hd=HD%20Key%20Tree&keyringId=1"),
    );
    await page.reload();
    await page.locator("tr", { hasText: "0x70997970" }).getByRole("switch").click();
    await page.getByText("Addresses in Rabby (2)").waitFor();
    await pick(browser, 0);
  },
  hands: (browser) => ({
    unlock: async (password) => {
      const page = await opened(browser);
      await page.locator("input[type=password]").fill(password);
      await page.keyboard.press("Enter");
      await page.waitForURL("**/dashboard");
      await page.close();
    },
    lock: async () => {
      const page = await opened(browser);
      await page.waitForURL("**/dashboard");
      // The last button of the bar opens the settings.
      await page.mouse.click(368, 28);
      await page.getByText("Lock Wallet").click();
      await page.locator("input[type=password]").waitFor();
      await page.close();
    },
    pick: (index) => pick(browser, index),
    answer: async (answer) => {
      for (const page of browser.context.pages()) {
        if (!page.url().includes("/notification.html")) continue;
        const names = answer === "yes" ? ["Connect", "Confirm", "Sign", "Add"] : ["Cancel"];
        for (const name of names) {
          const one = button(page, name);
          if ((await one.isVisible()) && (await one.isEnabled())) {
            await one.click({ timeout: 2_000 });
            break;
          }
        }
      }
    },
  }),
};
