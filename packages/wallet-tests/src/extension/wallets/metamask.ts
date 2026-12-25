/** MetaMask, from the archive of its release. */
import type { Page } from "playwright";
import type { Extension } from "../Extension.ts";
import { byTestId, clickAny, shows } from "../Extension.ts";
import { json, type Route } from "../Network.ts";

/** The contract MetaMask upgrades an account to (EIP-7702), at one address on every chain. */
const DELEGATOR = "0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B";

/**
 * Where MetaMask batches: the list it reads from its servers at each start, in the shape it is
 * served in, cut down to one chain. Each entry is signed by MetaMask, and the wallet checks the
 * signature. Read on 2026-12-24.
 */
const eip7702 = {
  confirmations_eip_7702: {
    supportedChains: ["0x2105"],
    contracts: {
      "0x2105": [
        {
          address: DELEGATOR,
          name: "Base",
          signature:
            "0xbdddd2e925cf2cc7e148d3c11b02c917995fba8f3a3dc0b73c0059d029feca88014e723b8a32b2310a60c5b1cc17dfb3ae180b5a39f1d3264f985314b9168e0a1c",
        },
      ],
    },
  },
};

const flags: Route = ({ host, path }) =>
  host === "client-config.api.cx.metamask.io" && path.startsWith("/v1/flags")
    ? json([eip7702])
    : undefined;

/** The button of the window that connects, and of no other. */
const CONNECT = "confirm-btn";
const YES = [CONNECT, "confirm-footer-button", "confirmation-submit-button"];
const NO = ["cancel-btn", "confirm-footer-cancel-button", "confirmation-cancel-button"];

const account = (page: Page, index: 0 | 1) =>
  byTestId(page, `multichain-account-cell-name-Account ${index + 1}`);

/** What a page of the extension reads its storage with. */
declare const chrome: {
  readonly storage: { readonly local: { readonly get: (keys: null) => Promise<unknown> } };
};

const unlock = async (page: Page, password: string) => {
  await byTestId(page, "unlock-password").fill(password);
  await byTestId(page, "unlock-submit").click();
};

export const metamask: Extension = {
  id: "io.metamask",
  name: "MetaMask",
  release: {
    version: "13.61.1",
    url: "https://github.com/MetaMask/metamask-extension/releases/download/v13.61.1/metamask-chrome-13.61.1.zip",
    sha256: "8ca334c5d086f2b269c7f7f820b90ce631282d1074780127b0a06c673f3b3d1c",
  },
  nodeOf: (host) =>
    ({ "mainnet.infura.io": 1, "base-mainnet.infura.io": 8453 })[host] as number | undefined,
  routes: [flags],
  contracts: [
    {
      address: DELEGATOR,
      sha256: "ecade4941a4b9705e8550a3a3004d1b72157b837716c9a550a9968d790db1504",
    },
    {
      address: "0x0000000071727De22E5E9d8BAf0edAc6f37da032",
      sha256: "4dcad467095cd9af58006b270475ac7591c6946bca08552f6789727097b51eae",
    },
    {
      address: "0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3",
      sha256: "ca44f6d8d1b2a105156a57e190e7582184fcadbbac03855778df6e4add6f9d30",
    },
  ],
  differs: {
    capabilities: {
      because:
        "The first batch asks the user to upgrade their account. It says `atomic` for the chains it batches on, and for no other.",
      facts: { atomic: "ready", names: ["atomic", "auxiliaryFunds"], everyChain: false },
    },
    batchReverts: {
      because:
        "It says a batch that reverted failed with status 500, and gives no receipt. It says the same of one that was sped up and mined, so `Tx.wait` ends with `TxLost`: look in the wallet before you send again.",
      facts: { ended: "TxLost UnknownBatch" },
    },
    elsewhere: {
      because:
        "It batches only on the chains of its own list. On a chain your app just added, it refuses every signature until the app asks for the accounts again: a [bug](https://github.com/MetaMask/metamask-extension/issues/47773) since 13.55.0, and [what to do about it](/reference/connection/switch-chain/#a-chain-just-added-to-metamask).",
      facts: { signatures: 2, ended: "SignerError Unauthorized" },
    },
    locked: {
      because:
        "It says nothing to the app: the connection stays, and a request waits for the password.",
      facts: {
        state: "connected",
        planned: "1 signatures",
        whileLocked: "waits",
        unlocked: "signed",
      },
    },
    lockedReturn: {
      because: "It gives its accounts to a page it knows, locked or not.",
      facts: { comesBack: "connected" },
    },
    late: {
      because: "It does not answer a switch while it shows a request.",
      facts: { moved: false },
    },
    answers: {
      because:
        "It refuses a batch for another chain than the one it is on. It does not read the chain of a transaction, and sends it on the chain it is on.",
      facts: {
        transactionElsewhere: "sent on the first chain",
        typedElsewhere: "refused: -32603",
        unknownMethod: "refused: -32601",
        batchElsewhere: "refused: -32602",
      },
    },
  },
  setUp: async ({ context, url }, phrase, password) => {
    const page = await context.newPage();
    await page.goto(url("home.html"));
    await byTestId(page, "onboarding-import-wallet").click();
    await byTestId(page, "onboarding-import-with-srp-button").click();
    const words = byTestId(page, "srp-input-import__srp-note");
    await words.click();
    // Typed: the field makes a box of each word as it comes.
    await words.pressSequentially(phrase);
    await byTestId(page, "import-srp-confirm").click();
    await byTestId(page, "create-password-new-input").fill(password);
    await byTestId(page, "create-password-confirm-input").fill(password);
    await byTestId(page, "create-password-terms").click();
    await byTestId(page, "create-password-submit").click();
    await byTestId(page, "passkey-maybe-later-button").click();
    await byTestId(page, "metametrics-i-agree").click();
    await byTestId(page, "onboarding-complete-done").click();
    // It is home once it has noted that the setup is over. It may ask for the password on the way.
    const menu = byTestId(page, "account-menu-icon");
    const asked = byTestId(page, "unlock-password");
    do {
      await page.goto(url("home.html"));
      if ((await shows(menu.or(asked), 2_000)) && (await asked.isVisible()))
        await unlock(page, password);
    } while (!(await shows(menu, 2_000)));
    await menu.click();
    // The button says so once the wallet has looked for the accounts it knows.
    await page.getByText("Add account", { exact: true }).click();
    await account(page, 1).click();
    await byTestId(page, "account-menu-icon").click();
    await account(page, 0).click();
    // It writes what it knows seconds after it learned it, and later on a slow machine. This page
    // is a file of the extension: the pages of the wallet keep its storage from a script.
    const file = await context.newPage();
    await file.goto(url("manifest.json"));
    const written = () =>
      file.evaluate(async () =>
        JSON.stringify(await chrome.storage.local.get(null)).includes("Account 2"),
      );
    while (!(await written())) await file.waitForTimeout(250);
  },
  hands: ({ context, url }) => {
    /** Its window: the one it would open for a prompt. */
    let prompts: Page | undefined;
    /** Whether the second account was ticked in the window that connects. */
    let both = false;
    /** Its home, for what a person does without being asked. */
    const home = async () => {
      const page = await context.newPage();
      await page.goto(url("home.html"));
      return page;
    };
    return {
      unlock: async (password) => {
        const page = await home();
        await unlock(page, password);
        await byTestId(page, "account-options-menu-button").waitFor();
        await page.close();
        // A prompt opened while it was locked goes on asking for the password.
        await prompts?.close();
      },
      lock: async () => {
        const page = await home();
        await byTestId(page, "account-options-menu-button").click();
        await byTestId(page, "global-menu-lock").click();
        await byTestId(page, "unlock-password").waitFor();
        await page.close();
      },
      pick: async (index) => {
        const page = await home();
        await byTestId(page, "account-menu-icon").click();
        await account(page, index).click();
        await byTestId(page, "account-menu-icon").waitFor();
        await page.close();
      },
      answer: async (answer) => {
        if (prompts === undefined || prompts.isClosed()) {
          prompts = await context.newPage();
          await prompts.goto(url("notification.html"));
        }
        // To connect, the user gives both accounts. The button says that it is this window: its
        // accounts may be drawn after it, and are waited for.
        if (answer === "yes" && !both && (await byTestId(prompts, CONNECT).isVisible())) {
          await byTestId(prompts, "account-selection-section").click();
          await account(prompts, 1).click();
          await byTestId(prompts, "connect-more-accounts-button").click();
          both = true;
        }
        // The window that connects may come between the look above and this one: it is for the
        // next.
        const yes = both ? YES : YES.filter((id) => id !== CONNECT);
        await clickAny(prompts, answer === "yes" ? yes : NO);
      },
    };
  },
};
