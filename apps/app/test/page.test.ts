import { describe } from "vite-plus/test";
import { expect } from "@ethect/examples-devnet/browser";
import { TEXT } from "../src/programs/sign.ts";
import { action, ASK, connect, MOVE, pick, press, said, SEND, SIGN, SIGNED, test } from "./app.ts";

const BOB = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

describe.concurrent("what the page does with a wallet", () => {
  test("connects first, then signs, and the server says who signed", async ({ app }) => {
    const { page } = app;
    await press(page, "Sign it");
    await expect(said(page, SIGN)).toHaveText("Connect a wallet first.");
    await pick(page, "Plain Wallet");
    await app.approve();
    await expect(said(page, SIGN)).toHaveText("Answer in your wallet.");
    // The wallet shows what the page says it does.
    await expect(action(page, SIGN).locator("blockquote")).toHaveText(TEXT);
    await expect(page.locator("dialog[data-wallet] pre")).toHaveText(TEXT);
    await app.approve();
    await expect(said(page, SIGN)).toHaveText(SIGNED);
  });

  test("switches network, then sends 0 to oneself there, until its block", async ({ app }) => {
    const { page } = app;
    await connect(app);
    await action(page, MOVE).getByRole("button", { name: "Second chain" }).click();
    await app.approve();
    await expect(said(page, MOVE)).toHaveText("Your wallet is on Second chain now.");
    await expect(action(page, SEND)).toContainText("the test ether of Second chain");
    await press(page, "Send 0 to myself");
    await app.approve();
    // The first chain has the contracts of the devnet in its first blocks. This one had nothing.
    await expect(said(page, SEND)).toContainText("Done: it is in block 1.");
    await expect(said(page, SEND).getByRole("link")).toHaveAttribute(
      "href",
      /^https:\/\/example\.com\/tx\/0x[0-9a-f]{64}$/,
    );
    const requests = await app.run(app.wallets.plain.requests);
    const sent = requests.filter(({ method }) => method === "eth_sendTransaction");
    expect(sent.map(({ params }) => params)).toEqual([
      [{ chainId: "0x7a6a", data: "0x", from: BOB, to: BOB, value: "0x0" }],
    ]);
  });

  test("takes a no for an answer, in the list and in the wallet", async ({ app }) => {
    const { page } = app;
    await press(page, "Send 0 to myself");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    // No wallet was asked: nobody said no to one.
    await expect(said(page, SEND)).toHaveText("No wallet is connected.");
    await expect(said(page, SEND)).not.toHaveClass(/bad/);
    await connect(app);
    await press(page, "Send 0 to myself");
    await app.reject();
    await expect(said(page, SEND)).toHaveText("You said no, and nothing was done.");
    await expect(said(page, SEND)).not.toHaveClass(/bad/);
  });

  test("asks a wallet what it can do, and its owner nothing", async ({ app }) => {
    const { page } = app;
    await press(page, "Ask it");
    await expect(said(page, ASK)).toHaveText("Connect a wallet first.");
    await pick(page, "Batching Wallet");
    await app.approve();
    // No window of the wallet opens for the answer.
    await expect(said(page, ASK)).toHaveText("Batching Wallet says:");
    await expect(action(page, ASK).getByRole("listitem")).toHaveText([
      'First chainSeveral steps with one approval.atomic {"status":"supported"}',
      'Second chainSeveral steps with one approval.atomic {"status":"supported"}',
    ]);
  });

  test("has a plain sentence for a wallet that does not say what it can do", async ({ app }) => {
    const { page } = app;
    await connect(app);
    await press(page, "Ask it");
    await expect(said(page, ASK)).toHaveText(
      "Plain Wallet says nothing about it. One approval for each step.",
    );
  });

  test("goes on asking when the network goes away, until the block is there", async ({ app }) => {
    const { page } = app;
    await connect(app);
    await app.faster(5);
    await press(page, "Send 0 to myself");
    await page.locator("dialog[data-wallet]").waitFor();
    app.node("down");
    await app.approve();
    await expect(said(page, SEND)).toContainText(
      "Sent. The network does not answer: this page goes on asking.",
    );
    app.node("up");
    await expect(said(page, SEND)).toContainText(/Done: it is in block \d+\./);
  });

  test("sends nothing from a network that it does not have, and says so", async ({ app }) => {
    const { page } = app;
    await connect(app);
    await app.run(app.wallets.plain.setChain(1));
    await expect(page.locator("aside")).toContainText("A network that this page does not have");
    await press(page, "Send 0 to myself");
    await expect(said(page, SEND)).toHaveText(
      "Your wallet is on a network that this page does not have. Switch network first.",
    );
    await action(page, MOVE).getByRole("button", { name: "First chain" }).click();
    await app.approve();
    await expect(page.locator("aside")).toContainText("First chain");
  });
});
