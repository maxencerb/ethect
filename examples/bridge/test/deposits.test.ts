import { Effect } from "effect";
import { describe } from "vite-plus/test";
import { Call, Erc20, Transport, Tx } from "@ethect/core";
import { Deposit } from "@ethect/core/op-stack";
import { Anvil, Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import { ethereum, l2 } from "../src/chains.ts";
import { expect, test } from "./app.ts";
import {
  act,
  as,
  card,
  carry,
  CBETH,
  connect,
  ETHER,
  fill,
  move,
  network,
  step,
  USDC,
} from "./person.ts";

describe.concurrent("deposits", () => {
  test("moves ether to the other chain", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await fill(app, l2.name, "ETH", "1.5");
    await expect(app.page.getByText(`Fee on ${ethereum.name}`)).toBeVisible();
    await move(app, l2.name);
    await app.approve();
    await expect(step(app)).toContainText("Arrived");
    await app.page.reload();
    await expect(step(app)).toContainText("Arrived");
    await carry(app);
    await expect(card(app).locator("li[data-state=done]")).toHaveCount(3);
    const { alice } = app.world.accounts;
    const ether = await app.run(Call.balance(alice).pipe(Transport.on(l2)));
    expect(ether).toBe(10_001n * ETHER + ETHER / 2n);
  });
});

describe.concurrent("a transfer that is kept", () => {
  test("is said when it cannot be read, and found by its hash", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await fill(app, l2.name, "ETH", "1.5");
    await move(app, l2.name);
    await app.approve();
    await expect(step(app)).toContainText("Arrived");
    // As a later version of the page, that writes another form.
    await app.page.evaluate(() => {
      const kept = Object.entries(localStorage).find(([key]) => key.startsWith("bridge:"))!;
      localStorage.setItem(kept[0], JSON.stringify({ version: 2, ...JSON.parse(kept[1]), id: 1 }));
    });
    await app.page.reload();
    await expect(card(app)).toContainText("kept here that this page cannot read");
    await expect(card(app).getByLabel("Hash")).toHaveValue(/^0x[0-9a-f]{64}$/);
    await act(app, "Find it");
    await expect(card(app)).toContainText("1.5 ETH");
    await expect(step(app)).toContainText("Arrived");
    await expect(app.page.getByRole("article")).toHaveCount(1);
  });
});

describe.runIf(process.env["NIGHT"]).concurrent("deposits, at night", () => {
  test("asks for no signature when the browser keeps nothing", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await app.page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("full", "QuotaExceededError");
      };
    });
    await fill(app, l2.name, "ETH", "1");
    await move(app, l2.name);
    await expect(app.page.getByRole("alert")).toContainText("Your browser keeps nothing");
    await expect(app.page.getByRole("article")).toHaveCount(0);
  });

  test("moves a token of 6 decimals, with an approval first", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await fill(app, l2.name, "USDC", "12.345678");
    await expect(app.page.getByText(`Fee on ${ethereum.name}`)).toBeVisible();
    await move(app, l2.name);
    await app.approve();
    await expect(step(app)).toContainText("Arrived");
    await carry(app);
    await expect(card(app).locator("li[data-state=done]")).toHaveCount(3);
    const { alice } = app.world.accounts;
    const units = await app.run(Erc20(USDC!.at!.l2).balanceOf(alice).pipe(Transport.on(l2)));
    expect(units).toBe(12_345_678n);
  });

  test("asks again for a token that was not handed over", async ({ app }) => {
    // The token takes more gas than was bought for it, for a while.
    const token = { address: CBETH!.at!.l2, code: "0xfe" } as const;
    const code = await app.run(Eth.getCode(token.address).pipe(Transport.on(l2)));
    await app.run(Anvil.setCode(token.address, token.code).pipe(Transport.on(l2)));
    const hash = await app.run(
      Effect.gen(function* () {
        const { alice } = app.world.accounts;
        const { ethereum: token, l2: remoteToken } = CBETH!.at!;
        yield* Tx.send(Erc20(token).approve(l2.opStack.l1StandardBridge, ETHER));
        const receipt = yield* Tx.send(
          Deposit.erc20(l2, { token, remoteToken, to: alice, amount: ETHER }),
        );
        return receipt.transactionHash;
      }).pipe((effect) => as("carol", app, effect), Transport.on(ethereum)),
    );
    await connect(app, "Batching Wallet");
    await app.page.getByText("Find a transfer").click();
    await app.page.getByLabel("Hash of the first transaction").fill(hash);
    await app.page.getByRole("button", { name: "Find" }).click();
    await carry(app);
    await expect(card(app)).toContainText("1 cbETH");
    await expect(card(app)).toContainText("was not handed over");
    await app.run(Anvil.setCode(token.address, code).pipe(Transport.on(l2)));
    await act(app, "Ask again");
    await app.approve();
    await app.approve();
    await expect(card(app)).toContainText(`It is on ${l2.name} now`);
    await app.page.reload();
    await expect(card(app).locator("li[data-state=done]")).toHaveCount(3);
  });

  test("goes to the other chain from the button, and keeps what is in the form", async ({
    app,
  }) => {
    const { page } = app;
    await connect(app, "Batching Wallet");
    await fill(app, l2.name, "ETH", "1.5");
    await network(app, ethereum).click();
    await page.getByRole("dialog").getByRole("button", { name: l2.name }).click();
    await app.approve();
    await expect(network(app, l2)).toBeVisible();
    // Another wallet is asked, and says no: the account is still there.
    await page.getByRole("button", { name: /^0x/ }).click();
    await page.getByRole("button", { name: "Switch wallet" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Plain Wallet" }).click();
    await app.reject();
    await page.getByRole("button", { name: "Close" }).click();
    await expect(page.getByLabel("Amount")).toHaveValue("1.5");
  });

  test("refuses a token that exists on one side only", async ({ app }) => {
    await app.run(Anvil.setCode(USDC!.at!.l2, "0x").pipe(Transport.on(l2)));
    await connect(app, "Batching Wallet");
    await fill(app, l2.name, "USDC", "1");
    await expect(app.page.getByRole("alert")).toContainText("has no counterpart");
    await expect(app.page.getByRole("button", { name: `Move to ${l2.name}` })).toBeDisabled();
  });

  test("says that a reorganization took a deposit back", async ({ app }) => {
    await connect(app, "Batching Wallet");
    await fill(app, l2.name, "ETH", "1");
    await move(app, l2.name);
    await app.approve();
    await expect(step(app)).toContainText("Arrived");
    await app.faster(5);
    // Its transaction is undone, and its nonce is used by another one.
    const { alice } = app.world.accounts;
    await app.run(
      Effect.gen(function* () {
        yield* Anvil.mine(2);
        yield* AnvilNode.reorg(3);
        yield* as("alice", app, Tx.send({ to: alice, value: 1n }));
      }).pipe(Transport.on(ethereum)),
    );
    // The page believes it once a few blocks in a row say so.
    const alert = card(app).getByRole("alert");
    await expect
      .poll(
        async () => {
          await app.run(Anvil.mine().pipe(Transport.on(ethereum)));
          return alert.count();
        },
        { intervals: [500] },
      )
      .toBe(1);
    await expect(alert).toContainText("took the place of this one");
  });

  test("shows a transfer in another tab", async ({ app }) => {
    const other = await app.page.context().newPage();
    await other.goto("/");
    await connect(app, "Batching Wallet");
    await fill(app, l2.name, "ETH", "0.000000000000000001");
    await move(app, l2.name);
    await app.approve();
    await expect(other.getByRole("article")).toHaveText(/0\.000000000000000001 ETH/);
    await expect(other.locator("[aria-current=step]")).toContainText("Arrived");
    await carry(app);
    await expect(other.locator("li[data-state=done]")).toHaveCount(3);
  });
});
