/** Ambire, from the archive of its release. */
import { Address } from "@ethect/core";
import { accounts } from "../../suite/chains.ts";
import type { Browser, Extension } from "../Extension.ts";
import { byTestId, clickAny } from "../Extension.ts";
import { json, type Route } from "../Network.ts";

const NODES: Record<string, number> = { "/ethereum": 1, "/base": 8453 };

/** The sites and accounts Ambire warns of: without the list it warns of every one. */
const scams: Route = ({ host, path }) =>
  host === "cena.ambire.com" && path.startsWith("/api/v3/scamchecker/data")
    ? json({ version: 1, domains: ["scam.example"], addresses: [`0x${"dead".repeat(10)}`] })
    : undefined;

const YES = [
  "dapp-connect-button",
  "button-sign",
  "transaction-button-sign",
  "action-request-resolve-button",
];
const NO = [
  "reject-request-option-current",
  "action-request-reject-button",
  "transaction-button-reject",
];

const ACCOUNT = Address.checksum(accounts[1]);

const REVERTS = "Transaction cannot be sent because it will revert onchain.";

/**
 * A page of the wallet. One that is followed by a request of the app is left open: when a page of
 * Ambire closes, what an app asks in the same instant is answered with `undefined`, and its window
 * opens all the same.
 */
const opened = async ({ context, url }: Browser, path: string) => {
  const page = await context.newPage();
  await page.goto(url(`tab.html#/${path}`));
  return page;
};

export const ambire: Extension = {
  id: "com.ambire.wallet",
  name: "Ambire",
  release: {
    version: "7.3.2",
    url: "https://github.com/AmbireTech/extension/releases/download/v7.3.2/ambire-extension-v7.3.2-webkit.zip",
    sha256: "365e8626febaadec737e8fef2f9a33597e3a957128ee98048f7d58bd12bde35b",
  },
  nodeOf: (host, path) => (host === "invictus.ambire.com" ? NODES[path] : undefined),
  routes: [scams],
  contracts: [
    // What it upgrades an account to (EIP-7702).
    {
      address: "0x5A7FC11397E9a8AD41BF10bf13F22B0a63f96f6d",
      sha256: "3672afb52b82b15617763f44b5bebb59705f2d74d287957f2926c1e0f58171a6",
    },
    {
      address: "0x26cE6745A633030A6faC5e64e41D21fb6246dc2d",
      sha256: "2b980927daff6517a3269b9719e56e3b816bbdb26a99cfaf905a8a2609f3d43c",
    },
    {
      address: "0x0000000071727De22E5E9d8BAf0edAc6f37da032",
      sha256: "4dcad467095cd9af58006b270475ac7591c6946bca08552f6789727097b51eae",
    },
    // What Base charges for the data of a transaction, asked before each one.
    {
      address: "0x420000000000000000000000000000000000000F",
      implementation: "0x4f1db3c6abd250ba86e0928471a8f7db3afd88f1",
      sha256: "7aa17f1e8903b613e70ee03330c01c5b74f490d1b0f9d659273bb2039a4fab6f",
    },
    {
      address: "0x4200000000000000000000000000000000000015",
      implementation: "0x8bde8f549f56d405f07e1aa15df9e1fc69839881",
      sha256: "976585ff4a1c8d741ba36db6d3b001e74d0a4346818321dfc29be5cd8e00fdd3",
    },
  ],
  differs: {
    permissions: {
      because:
        "It names no permission before the app asked for one with `wallet_requestPermissions`.",
      facts: { held: "none" },
    },
    transaction: {
      because: "It runs a transaction first, and does not let the user sign one that would revert.",
      facts: { reverts: "SignerRejected" },
    },
    capabilities: {
      because:
        "It also sponsors transactions with a paymaster, and says `atomicBatch`, the older name of `atomic`.",
      facts: { names: ["atomic", "atomicBatch", "auxiliaryFunds", "paymasterService"] },
    },
    batchReverts: {
      because: "It runs a batch first, and does not let the user sign one that would revert.",
      facts: { ended: "SignerRejected" },
    },
    elsewhere: {
      because: "On a chain it was just given it has no batch: each call is a transaction.",
      facts: { signatures: 2 },
    },
    answers: {
      because:
        "The id of a batch is a string, `Transaction:0x…`. Its status has that id in parts, no chain at the top, and block numbers that are not hex. It does not refuse a capability it does not have: the user sees the batch. It does not read the chain of a transaction, and sends it on the chain it is on.",
      facts: {
        transactionElsewhere: "sent on the first chain",
        typedElsewhere: "refused: -32600",
        unknownMethod: "refused: -32601",
        sendCalls: "{ id: string }",
        callsStatus:
          "{ atomic: true, id: { bundler: undefined, identifier: 32 bytes, type: string }, receipts: [{ blockHash: 32 bytes, blockNumber: number, chainId: hex, gasUsed: hex, logs: [], status: hex, transactionHash: 32 bytes }], status: number, version: string }",
        unknownBatch: "refused: -32602",
        batchElsewhere: "refused: 4901",
        unknownCapability: "refused: 4001",
      },
    },
  },
  setUp: async (browser, phrase, password) => {
    const page = await opened(browser, "get-started");
    await byTestId(page, "import-existing-account-btn").click();
    await byTestId(page, "import-method-recovery-phrase").click();
    await byTestId(page, "enter-seed-phrase-field").fill(phrase);
    await byTestId(page, "import-button").click();
    await byTestId(page, "enter-pass-field").fill(password);
    await byTestId(page, "repeat-pass-field").fill(password);
    await byTestId(page, "create-keystore-pass-btn").click();
    // It takes the first account by itself.
    await byTestId(page, "add-more-accounts-btn").click();
    // The address on the row copies itself when it is clicked: the switch does not.
    await page.locator(`[data-testid="add-account-${ACCOUNT}"] label`).first().click();
    await byTestId(page, "button-import-account").click();
    await byTestId(page, "edit-btn-for-edit-name-field-1").waitFor();
    await byTestId(page, "button-proceed").click();
    await byTestId(page, "onboarding-completed-open-dashboard-btn").waitFor();
  },
  hands: (browser) => ({
    unlock: async (password) => {
      const page = await opened(browser, "unlock");
      await byTestId(page, "passphrase-field").fill(password);
      await byTestId(page, "button-unlock").click();
      await byTestId(page, "account-select-btn").waitFor();
      await page.close();
    },
    lock: async () => {
      const page = await opened(browser, "dashboard");
      // The lock is beside the list of the settings, out of a page that is as narrow as the popup.
      await page.setViewportSize({ width: 1200, height: 800 });
      await byTestId(page, "dashboard-hamburger-btn").click();
      await byTestId(page, "lock-extension-button").click();
      await byTestId(page, "passphrase-field").waitFor();
    },
    pick: async (index) => {
      const page = await opened(browser, "account-select");
      await page
        .getByText(`Account ${index + 1}`, { exact: true })
        .first()
        .click();
      await byTestId(page, "account-select-btn").waitFor();
    },
    // It opens a window for each request, and leaves the one that shows how a transaction goes.
    answer: async (answer) => {
      for (const page of browser.context.pages()) {
        if (!page.url().includes("/request-window.html")) continue;
        // A request that comes just before that window waits behind it, and its button for the next
        // one does nothing: the user opens the wallet, and the request from there.
        if (await page.getByText("Proceed to Next Request", { exact: true }).isVisible()) {
          const wallet = await opened(browser, "dashboard");
          await wallet.getByText("Open", { exact: true }).click({ timeout: 2_000 });
          await wallet.close();
          continue;
        }
        // What it knows would revert cannot be signed: all the user can do is say no.
        const signs = answer === "yes" && !(await page.getByText(REVERTS).isVisible());
        const calls = byTestId(page, "sign-account-op-scroll-view");
        // A list of calls is signed once it was read to its end.
        if (signs && (await calls.isVisible())) {
          await calls.hover({ timeout: 2_000 });
          await page.mouse.wheel(0, 5_000);
        }
        // Typed data longer than the window too, and there the button says so.
        const unread = page.getByText("Read the message", { exact: true });
        if (signs && (await unread.isVisible())) {
          await page.mouse.move(210, 480);
          await page.mouse.wheel(0, 5_000);
        }
        await clickAny(page, signs ? YES : NO);
      }
    },
  }),
};
