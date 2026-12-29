/** The page with every kind of wallet. The extension is in `page.test.ts`. */
import { describe } from "vite-plus/test";
import { expect } from "@ethect/examples-devnet/browser";
import { pick, press, said, SEND, SIGN, SIGNED, test, verifyHere, type Shown } from "./app.ts";

/** Signs, and sends. */
const use = async (page: Shown) => {
  await press(page, "Sign it");
  await expect(said(page, SIGN)).toHaveText(SIGNED);
  await press(page, "Send 0 to myself");
  await expect(said(page, SEND)).toContainText(/Done: it is in block \d+\./);
};

describe.concurrent("every kind of wallet signs, and sends", () => {
  test("a phone, which scans the code", async ({ app, standIns }) => {
    const { page } = app;
    await press(page, "Connect wallet");
    await pick(page, "WalletConnect");
    await expect(page.getByRole("img", { name: "Wallet connection QR code" })).toBeVisible();
    await press(page, "Copy link"); // see `scan.ts` of the stand-ins
    await expect(page.getByRole("dialog")).toBeHidden();
    await use(page);
    expect(await standIns.run(standIns.sessions)).toHaveLength(1);
  });

  test("a passkey, in its popup", async ({ app }) => {
    const { page } = app;
    await verifyHere(app);
    await press(page, "Connect wallet");
    await pick(page, "Coinbase Wallet");
    await expect(page.getByRole("dialog")).toBeHidden();
    await use(page);
  });

  test("the Safe around the page, with no click", async ({ app }) => {
    await verifyHere(app);
    await app.page.goto("/stand-ins/safe.html");
    await use(app.page.frameLocator("iframe"));
  });

  test("the key of the local node, in development", async ({ app }) => {
    const { page } = app;
    await press(page, "Connect wallet");
    await pick(page, "All wallets");
    await pick(page, "Local key");
    await expect(page.getByRole("dialog")).toBeHidden();
    await use(page);
  });
});
