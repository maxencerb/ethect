import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { describe } from "vite-plus/test";
import { Call, Erc20, Tx } from "@ethect/core";
import { Anvil, Eth } from "@ethect/core/rpc";
import { TestSigner } from "@ethect/core/testing";
import { Addresses, Devnet } from "@ethect/examples-devnet";
import { type App, appTest, expect } from "@ethect/examples-devnet/browser";

const fork = process.env["MAINNET_RPC_URL"];
const test = appTest(fileURLToPath(new URL("..", import.meta.url)), fork ? { fork } : {});

const STEAKHOUSE = "Steakhouse USDC";
const STEAKHOUSE_USDT = "Steakhouse USDT";

const card = ({ page }: App, vault: string) => page.getByRole("article", { name: vault });
const status = ({ page }: App) => page.locator("main > [role=status]");
const deposited = (app: App, vault: string) =>
  card(app, vault).locator("dl div", { hasText: "Your deposit" }).locator("dd");

/** Presses the button of the page, then a wallet in its list. */
const choose = async (app: App, wallet: string) => {
  await app.page.getByRole("button", { name: "Connect wallet" }).click();
  await app.page.getByRole("dialog").getByRole("button", { name: wallet }).click();
  await app.approve();
  await expect(app.page.getByRole("dialog")).toBeHidden(); // nothing behind it can be typed in
};

const connect = async (app: App, wallet: string) => {
  await choose(app, wallet);
  await expect(deposited(app, STEAKHOUSE)).toHaveText("0 USDC");
};

/** The button says the account once somebody is connected. */
const disconnect = async ({ page }: App) => {
  await page.getByRole("button", { name: /^0x/ }).click();
  await page.getByRole("button", { name: "Disconnect" }).click();
};

const submit = async (app: App, action: "Deposit" | "Withdraw", vault: string, amount: string) => {
  const form = card(app, vault).locator("form");
  await form.getByRole("button", { name: action, exact: true }).click();
  if (amount === "Max") await form.getByRole("button", { name: "Max" }).click();
  else await form.getByLabel("Amount").fill(amount);
  await form.locator("> button").click();
};

/** What a wallet was asked that its user has to answer. */
const prompts = async (app: App, wallet: "batching" | "plain") =>
  (await app.run(app.wallets[wallet].requests))
    .map(({ method }) => method)
    .filter((method) => /eth_send|wallet_send|signTyped/.test(method));

/** Sends from an account the wallets do not hold. */
const elsewhere = <A, E>(call: Call.Call<A, E>) =>
  Effect.gen(function* () {
    const accounts = yield* Eth.accounts();
    return yield* Tx.send(call).pipe(
      Effect.provide(TestSigner.layer({ unattended: true, accounts: [accounts[5]!] })),
    );
  });

describe.concurrent("morpho-deposit", () => {
  test("approves and deposits in one step when the wallet batches", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await app.approve();
    await expect(status(app)).toHaveText("Deposited 100 USDC in Steakhouse USDC");
    await expect(deposited(app, STEAKHOUSE)).toHaveText(/^(99\.99|100) USDC$/);
    expect(await prompts(app, "batching")).toEqual(["wallet_sendCalls"]);
  });

  test("approves, then deposits, when it does not, and leaves no allowance", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await submit(app, "Deposit", STEAKHOUSE, "1.239999");
    await app.approve();
    await app.approve();
    await expect(status(app)).toHaveText("Deposited 1.239999 USDC in Steakhouse USDC");
    expect(await prompts(app, "plain")).toEqual(Array(2).fill("eth_sendTransaction"));
    const [, bob] = await app.run(Eth.accounts());
    const usdc = Erc20(Addresses.USDC);
    expect(await app.run(usdc.allowance(bob!, Addresses.STEAKHOUSE_USDC))).toBe(0n);
  });

  test("withdraws a part, then everything", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await app.approve();
    await expect(deposited(app, STEAKHOUSE)).toHaveText(/^(99\.99|100) USDC$/);
    await submit(app, "Withdraw", STEAKHOUSE, "40");
    await app.approve();
    await expect(status(app)).toHaveText("Withdrew 40 USDC from Steakhouse USDC");
    await expect(deposited(app, STEAKHOUSE)).toHaveText(/^(59\.99|60) USDC$/);
    await submit(app, "Withdraw", STEAKHOUSE, "Max");
    await app.approve();
    await expect(deposited(app, STEAKHOUSE)).toHaveText("0 USDC");
    const [alice] = await app.run(Eth.accounts());
    expect(await app.run(Erc20(Addresses.STEAKHOUSE_USDC).balanceOf(alice!))).toBe(0n);
  });

  for (const [wallet, name] of [
    ["batching", "Batching Wallet"],
    ["plain", "Plain Wallet"],
  ] as const) {
    test(`finds its transaction again after a reload: ${wallet}`, async ({ app }) => {
      await connect(app, name);
      await submit(app, "Deposit", STEAKHOUSE, "100");
      if (wallet === "plain") await app.approve(); // the approval
      await expect(status(app)).toContainText("Depositing 100 USDC");
      await app.run(Anvil.setAutomine(false));
      await app.approve();
      await expect(status(app)).toHaveText("Depositing 100 USDC in Steakhouse USDC…");
      await app.page.reload();
      await expect(status(app)).toHaveText("Depositing 100 USDC in Steakhouse USDC…");
      await expect(
        card(app, STEAKHOUSE).getByRole("button", { name: "Deposit USDC" }),
      ).toBeDisabled();
      await app.run(Anvil.mine());
      await expect(status(app)).toHaveText("Deposited 100 USDC in Steakhouse USDC");
      await expect(deposited(app, STEAKHOUSE)).toHaveText(/^(99\.99|100) USDC$/);
    });
  }

  test("says that a transaction is kept that it cannot read, and forgets it when told", async ({
    app,
  }) => {
    await connect(app, "Batching Wallet");
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await expect(app.page.locator("dialog[data-wallet]")).toBeVisible();
    // A text that was cut. That of a later version of the page is not read either.
    await app.page.evaluate(() => {
      const [[key, text]] = Object.entries(localStorage) as [[string, string]];
      localStorage.setItem(key, text.slice(0, -5));
    });
    await app.page.reload();
    await app.reject(); // the window of the wallet is still there, and nobody hears its answer
    await expect(status(app)).toContainText("kept here that this page cannot read");
    await card(app, STEAKHOUSE).getByLabel("Amount").fill("100");
    const button = card(app, STEAKHOUSE).getByRole("button", { name: "Deposit USDC" });
    await expect(button).toBeDisabled();
    await app.page.getByRole("button", { name: "It is not: start again" }).click();
    await expect(button).toBeEnabled();
    expect(await app.page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  });
});

describe.runIf(process.env["NIGHT"]).concurrent("morpho-deposit, at night", () => {
  test("asks for no signature when the browser keeps nothing", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await app.page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("full", "QuotaExceededError");
      };
    });
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await expect(status(app)).toContainText("Your browser keeps nothing for this page");
    expect(await prompts(app, "batching")).toEqual([]);
  });

  test("keeps the amount when the user refuses, and clears it once it is deposited", async ({
    app,
  }) => {
    await connect(app, "Batching Wallet");
    const amount = card(app, STEAKHOUSE).getByLabel("Amount");
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await app.reject();
    await expect(status(app)).toHaveText("You refused in your wallet. Nothing was moved");
    await expect(amount).toHaveValue("100");
    await card(app, STEAKHOUSE).getByRole("button", { name: "Deposit USDC" }).click();
    await app.approve();
    await expect(status(app)).toHaveText("Deposited 100 USDC in Steakhouse USDC");
    await expect(amount).toHaveValue("");
  });

  test("lists the vaults with their rate, before any wallet", async ({ app }) => {
    const vault = card(app, STEAKHOUSE);
    await expect(vault).toContainText("Total deposits");
    await expect(vault.locator("dd").first()).toHaveText(/^\d+\.\d\d%$/);
    await expect(vault.locator("form")).toHaveCount(0);
  });

  test.skipIf(fork)("computes the rate the markets pay, less the fee", async ({ app }) => {
    // 6% on what is borrowed, 90% of it, compounded, less 5%: (e^0.054 - 1) × 0.95
    await expect(card(app, STEAKHOUSE).locator("dd").first()).toHaveText("5.27%");
    await expect(card(app, STEAKHOUSE).locator("dd").nth(1)).toHaveText("52,000,000 USDC");
  });

  test("says at once that it was clicked, and takes no second click", async ({ app }) => {
    await connect(app, "Batching Wallet");
    app.node("silent");
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await expect(status(app)).toHaveText("Checking…");
    await card(app, STEAKHOUSE).getByLabel("Amount").fill("100");
    await expect(
      card(app, STEAKHOUSE).getByRole("button", { name: "Deposit USDC" }),
    ).toBeDisabled();
  });

  test("asks about a prompt that was open when the page was left", async ({ app }) => {
    await connect(app, "Batching Wallet");
    for (const [answer, says] of [
      ["It is there", "It counts once it is in a block"],
      ["It is not: start again", undefined],
    ] as const) {
      await submit(app, "Deposit", STEAKHOUSE, "100");
      await expect(app.page.locator("dialog[data-wallet]")).toBeVisible();
      await app.page.reload();
      await expect(status(app)).toContainText("Your wallet may have sent this");
      await app.reject(); // the window of the wallet is still there, and nobody hears its answer
      await card(app, STEAKHOUSE).getByLabel("Amount").fill("100");
      const button = card(app, STEAKHOUSE).getByRole("button", { name: "Deposit USDC" });
      await expect(button).toBeDisabled();
      await app.page.getByRole("button", { name: answer }).click();
      if (says === undefined) await expect(status(app)).toHaveCount(0);
      else await expect(status(app)).toContainText(says);
      await expect(button).toBeEnabled();
    }
  });

  test("shows what an account does when the wallet comes back to it", async ({ app }) => {
    await connect(app, "Batching Wallet");
    const [alice, , carol] = await app.run(Eth.accounts());
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await expect(app.page.locator("dialog[data-wallet]")).toBeVisible();
    await app.run(app.wallets.batching.setAccounts([carol!]));
    await expect(status(app)).toHaveCount(0);
    await app.run(app.wallets.batching.setAccounts([alice!]));
    await expect(status(app)).toContainText("confirm in your wallet");
    await app.approve();
    await expect(status(app)).toHaveText("Deposited 100 USDC in Steakhouse USDC");
  });

  test("approves USDT from zero each time", async ({ app }) => {
    await connect(app, "Plain Wallet");
    const [, bob] = await app.run(Eth.accounts());
    const usdt = Erc20(Addresses.USDT);
    await app.run(
      usdt
        .approve(Addresses.STEAKHOUSE_USDT, 1n)
        .pipe(Tx.send, Effect.provide(TestSigner.layer({ unattended: true, accounts: [bob!] }))),
    );
    await submit(app, "Deposit", STEAKHOUSE_USDT, "100");
    await app.approve();
    await app.approve();
    await app.approve();
    await expect(status(app)).toHaveText("Deposited 100 USDT in Steakhouse USDT");
    expect(await prompts(app, "plain")).toEqual(Array(3).fill("eth_sendTransaction"));
  });

  test("goes on from the approval when the deposit was refused", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await submit(app, "Deposit", STEAKHOUSE_USDT, "100");
    await app.approve();
    await app.reject();
    await expect(status(app)).toHaveText("You refused in your wallet. Nothing was moved");
    await submit(app, "Deposit", STEAKHOUSE_USDT, "100");
    await app.approve(); // the deposit alone
    await expect(status(app)).toHaveText("Deposited 100 USDT in Steakhouse USDT");
    // the approval, the deposit that was refused, and the deposit
    expect(await prompts(app, "plain")).toEqual(Array(3).fill("eth_sendTransaction"));
  });

  test.skipIf(fork)("withdraws everything, also what was earned since Max", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await app.approve();
    await expect(deposited(app, STEAKHOUSE)).toHaveText("100 USDC");
    const form = card(app, STEAKHOUSE).locator("form");
    await form.getByRole("button", { name: "Withdraw", exact: true }).click();
    await form.getByRole("button", { name: "Max" }).click();
    const earned = 1_000_000n * Devnet.DOLLAR;
    await app.run(elsewhere(Devnet.Dollar(Addresses.USDC).mint(Addresses.STEAKHOUSE_USDC, earned)));
    await expect(deposited(app, STEAKHOUSE)).toHaveText("101.92 USDC");
    await form.locator("> button").click();
    await app.approve();
    await expect(status(app)).toHaveText("Withdrew everything from Steakhouse USDC");
    await expect(deposited(app, STEAKHOUSE)).toHaveText("0 USDC");
    const [alice] = await app.run(Eth.accounts());
    expect(await app.run(Erc20(Addresses.STEAKHOUSE_USDC).balanceOf(alice!))).toBe(0n);
  });

  test("says what is wrong with an amount", async ({ app }) => {
    await connect(app, "Plain Wallet");
    const input = card(app, STEAKHOUSE).getByLabel("Amount");
    const problem = card(app, STEAKHOUSE).getByRole("alert");
    for (const typed of ["abc", "0", "-1", "1,5", "1e3", "0.0000001"]) {
      await input.fill(typed);
      await expect(problem).toHaveText("This is not an amount of USDC");
    }
    await input.fill("10001");
    await expect(problem).toHaveText("You have 10000 USDC");
  });

  test.skipIf(fork)("says that a vault is full, and asks for no signature", async ({ app }) => {
    await connect(app, "Batching Wallet");
    const vault = Devnet.Vault(Addresses.STEAKHOUSE_USDC);
    await app.run(elsewhere(vault.setCap(0n)));
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await expect(status(app)).toHaveText(
      "This vault is full. Try a smaller amount, or another vault",
    );
    expect(await prompts(app, "batching")).toEqual([]);
  });

  test.skipIf(fork)("says why when the vault fills up as the user signs", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await app.approve();
    await expect(app.page.locator("dialog[data-wallet]")).toContainText("eth_sendTransaction");
    await app.run(elsewhere(Devnet.Vault(Addresses.STEAKHOUSE_USDC).setCap(0n)));
    await app.approve();
    await expect(status(app)).toHaveText(
      "This vault is full. Try a smaller amount, or another vault",
    );
  });

  test.skipIf(fork)("says that a vault cannot pay back now", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await app.approve();
    await expect(deposited(app, STEAKHOUSE)).toHaveText(/^(99\.99|100) USDC$/);
    const vault = Devnet.Vault(Addresses.STEAKHOUSE_USDC);
    await app.run(elsewhere(vault.setIlliquid(10n ** 18n)));
    await submit(app, "Withdraw", STEAKHOUSE, "50");
    await expect(status(app)).toHaveText(/has lent too much to pay this back now/);
  });

  test("shows in a second tab what the first one signed", async ({ app }) => {
    await connect(app, "Batching Wallet");
    const second = await app.page.context().newPage();
    await second.goto(app.page.url());
    await expect(second.getByRole("article", { name: STEAKHOUSE }).locator("form")).toBeVisible();
    await app.run(Anvil.setAutomine(false));
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await app.approve();
    await expect(second.locator("main > [role=status]")).toHaveText(/^Depositing 100 USDC/);
    await app.run(Anvil.mine());
    await expect(second.locator("main > [role=status]")).toHaveText(/^Deposited 100 USDC/);
    await expect(status(app)).toHaveText(/^Deposited 100 USDC/);
  });

  test("keeps what two tabs signed at the same time", async ({ app }) => {
    await connect(app, "Batching Wallet");
    const page = await app.page.context().newPage();
    await page.goto(app.page.url());
    const second = { ...app, page };
    await expect(deposited(second, STEAKHOUSE)).toHaveText("0 USDC");
    await app.run(Anvil.setAutomine(false));
    await card(app, STEAKHOUSE).getByLabel("Amount").fill("100");
    await card(second, STEAKHOUSE).getByLabel("Amount").fill("200");
    const clicks = [app, second].map((tab) =>
      card(tab, STEAKHOUSE).locator("form > button").click(),
    );
    await Promise.all(clicks);
    await app.approve();
    await app.approve();
    await expect(status(app)).toHaveText("Depositing 100 USDC in Steakhouse USDC…");
    await expect(status(second)).toHaveText("Depositing 200 USDC in Steakhouse USDC…");
    expect(await page.evaluate(() => Object.keys(localStorage).length)).toBe(2);
    await app.run(Anvil.mine());
    await expect(status(app)).toHaveText("Deposited 100 USDC in Steakhouse USDC");
    await expect(status(second)).toHaveText("Deposited 200 USDC in Steakhouse USDC");
    expect(await page.evaluate(() => Object.keys(localStorage).length)).toBe(0);
  });

  for (const [outcome, says] of [
    ["sped up", "Deposited 100 USDC in Steakhouse USDC"],
    ["cancelled", "You replaced the transaction in your wallet. Nothing was moved"],
  ] as const) {
    test(`follows a transaction the user ${outcome}`, async ({ app }) => {
      await connect(app, "Plain Wallet");
      await submit(app, "Deposit", STEAKHOUSE, "100");
      await app.approve(); // the approval
      await expect(status(app)).toContainText("Depositing 100 USDC");
      await app.run(Anvil.setAutomine(false));
      await app.faster(5);
      // The page asks what it carries, to know it again under another hash.
      const looked = app.page.waitForResponse((response) =>
        Boolean(response.request().postData()?.includes("eth_getTransactionByHash")),
      );
      await app.approve();
      await looked;

      const { provider, requests } = app.wallets.plain;
      const [, bob] = await app.run(Eth.accounts());
      const last = (await app.run(requests)).findLast(
        ({ method }) => method === "eth_sendTransaction",
      );
      const [sent] = last!.params as [object];
      const nonce = await app.run(Eth.getTransactionCount(bob!, "latest"));
      const replacing = provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            ...(outcome === "sped up" ? sent : { from: bob, to: bob }),
            nonce: `0x${nonce.toString(16)}`,
            maxFeePerGas: "0x174876e800",
            maxPriorityFeePerGas: "0x2540be400",
          },
        ],
      });
      await app.approve();
      await replacing;
      while ((await status(app).textContent()) !== says) await app.mine();
    });
  }

  test("keeps a batch its wallet cannot tell about, until the user looked", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await app.run(Anvil.setAutomine(false));
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await app.approve();
    await expect(status(app)).toHaveText("Depositing 100 USDC in Steakhouse USDC…");
    // The same account, in the wallet that did not take the batch.
    const [alice] = await app.run(Eth.accounts());
    await app.run(app.wallets.plain.setAccounts([alice!]));
    await disconnect(app);
    await choose(app, "Plain Wallet");
    await app.faster(5);
    // A wallet that cannot say is asked for a few blocks.
    const forget = app.page.getByRole("button", { name: "It is not: start again" });
    while (!(await forget.isVisible())) await app.mine();
    await expect(status(app)).toContainText("This wallet does not know the transaction");
    await forget.click();
    await expect(status(app)).toHaveCount(0);
  });

  test("asks the wallet to come back from another chain", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await app.run(app.wallets.batching.setChain(1));
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await expect(app.page.locator("dialog[data-wallet]")).toContainText(
      "wallet_switchEthereumChain",
    );
    await app.reject();
    await expect(status(app)).toHaveText("You refused in your wallet. Nothing was moved");
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await app.approve();
    await app.approve();
    await expect(status(app)).toHaveText("Deposited 100 USDC in Steakhouse USDC");
  });

  test("keeps the connection over a reload, and forgets it when asked", async ({ app }) => {
    await connect(app, "Plain Wallet");
    await app.page.reload();
    await expect(deposited(app, STEAKHOUSE)).toHaveText("0 USDC");
    await disconnect(app);
    await expect(app.page.getByRole("button", { name: "Connect wallet" })).toBeVisible();
    await app.page.reload();
    await expect(app.page.getByRole("button", { name: "Connect wallet" })).toBeVisible();
  });

  test("shows the position of another account when the wallet changes", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await submit(app, "Deposit", STEAKHOUSE, "100");
    await app.approve();
    await expect(deposited(app, STEAKHOUSE)).toHaveText(/^(99\.99|100) USDC$/);
    const [, , carol] = await app.run(Eth.accounts());
    await app.run(app.wallets.batching.setAccounts([carol!]));
    await expect(deposited(app, STEAKHOUSE)).toHaveText("0 USDC");
    await expect(status(app)).toHaveCount(0);
  });

  test("says that the network does not answer, and goes on when it does", async ({ app }) => {
    await app.faster(5);
    app.node("busy");
    await app.page.reload();
    await expect(app.page.getByRole("alert")).toHaveText(/The network does not answer/);
    app.node("up");
    await expect(card(app, STEAKHOUSE)).toBeVisible();
    await expect(app.page.getByRole("alert")).toHaveCount(0);
  });
});
