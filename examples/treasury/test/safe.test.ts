import { describe } from "vite-plus/test";
import { Erc20 } from "@ethect/core";
import { Anvil } from "@ethect/core/rpc";
import { Addresses, Devnet } from "@ethect/examples-devnet";
import { expect } from "@ethect/examples-devnet/browser";
import { people } from "../contracts/deploy.ts";
import { type Frame, type Seen, test } from "./safe.ts";

const LIST = "ada.eth, 1250.50, Invoice 12\ngrace.eth, 0.2 ETH, Travel";
const TITLE = "2 payments: 1,250.5 USDC and 0.2 ETH";

const list = (app: Frame) => app.getByLabel("Payments, one on each line");
const propose = (app: Frame) => app.getByRole("button", { name: /^Propose/ });
const runs = (app: Frame) => app.getByRole("article");
/** The button of an owner, in the page around. */
const press = ({ page }: Seen, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true }).first().click();

const proposed = async (seen: Seen, text = LIST) => {
  await list(seen.app).fill(text);
  await propose(seen.app).click();
  await press(seen, "Sign");
  await expect(list(seen.app)).toHaveValue("");
};

describe.concurrent("in a Safe", () => {
  test("is signed by one owner, then by another who opens it, and paid", async ({
    app: devnet,
    inSafe,
  }) => {
    const olivia = await inSafe({ threshold: 2 });
    await proposed(olivia);
    const run = runs(olivia.app);
    await expect(run).toHaveAccessibleName(TITLE);
    await expect(run).toContainText("Signed by olivia.eth. Waits for 1 of omar.eth or oscar.eth");

    // It is one transaction, and nothing of it is kept by the page.
    const omar = await olivia.another();
    await expect(runs(omar.app)).toContainText("Signed by olivia.eth. Waits for 1 of");
    await runs(omar.app).getByText("Proposed").click();
    await expect(runs(omar.app)).toContainText("Invoice 12");

    await press(omar, /^Sign as 0x9965/);
    for (const { app } of [olivia, omar]) {
      await expect(runs(app)).toContainText("Signed by olivia.eth and omar.eth. One of you has to");
    }
    await press(omar, "Execute");
    for (const { app } of [olivia, omar]) await expect(runs(app)).toContainText("Paid, in 0x");

    const usdc = await devnet.run(Erc20(Addresses.USDC).balanceOf(people.ada));
    expect(usdc).toBe(Devnet.DEAL + 1_250_500_000n);
    // The queue has what waits. The page says where the rest is.
    await olivia.page.reload();
    await expect(olivia.app.getByText("None waits")).toBeVisible();
    await expect(olivia.app.getByText("What ended before you opened this page")).toBeVisible();
  });
});

describe.runIf(process.env["NIGHT"]).concurrent("in a Safe, at night", () => {
  test("is connected with no click, and says what the Safe is", async ({ inSafe }) => {
    const { app } = await inSafe({ threshold: 2 });
    await expect(app.getByText("2 of 3 owners sign")).toHaveText(
      "2 of 3 owners sign: olivia.eth, omar.eth, oscar.eth",
    );
    await expect(app.getByLabel("This Safe")).toContainText("10,000 USDC");
    await expect(app.getByLabel("This Safe")).toContainText("100 ETH");
    // The visitor has MetaMask too. In a Safe, the Safe pays.
    await expect(app.getByRole("button", { name: "Batching Wallet" })).toHaveCount(0);
  });

  test("checks the list while it is typed", async ({ inSafe }) => {
    const { app } = await inSafe({ threshold: 2 });
    await list(app).fill("nobody.eth, 1\nada.eth, 1.1234567\nada.eth, 9000\ngrace.eth, 9000");
    const lines = app.getByRole("row");
    await expect(lines.nth(0)).toContainText("nobody.eth has no address");
    await expect(lines.nth(1)).toContainText("USDC has 6 decimals at most");
    await expect(lines.nth(2)).toContainText("0x14dC79964da2C08b23698B3D3cc7Ca32193d9955");
    await expect(app.getByText("The list pays")).toHaveText(
      "The list pays 18,000 USDC, and there is 10,000 USDC",
    );
    await expect(propose(app)).toBeDisabled();
  });

  test("is paid at once in a Safe of one owner", async ({ inSafe }) => {
    const seen = await inSafe({ owners: 1 });
    await expect(seen.app.getByText("One owner: olivia.eth")).toBeVisible();
    await proposed(seen, "ada.eth, 5");
    await expect(runs(seen.app)).toContainText("Paid, in 0x");
  });

  test("says that nothing was sent when the owner closes the window", async ({ inSafe }) => {
    const seen = await inSafe({ threshold: 2 });
    await list(seen.app).fill(LIST);
    await propose(seen.app).click();
    await expect(seen.app.getByRole("status")).toContainText("Sign it in the window of Safe");
    await press(seen, "Close");
    await expect(seen.app.getByRole("alert")).toHaveText("You refused. Nothing was sent");
    await expect(list(seen.app)).toHaveValue(LIST);
    await expect(propose(seen.app)).toBeEnabled();
  });

  test("counts a signature that comes after the owner gave up", async ({ inSafe }) => {
    const seen = await inSafe({ threshold: 2 });
    await list(seen.app).fill(LIST);
    await propose(seen.app).click();
    const gone = seen.app.getByRole("button", { name: "The window is gone" });
    await expect(gone).toBeVisible();
    await gone.dispatchEvent("click"); // the window covers it here
    await expect(propose(seen.app)).toBeEnabled();
    await press(seen, "Sign");
    await expect(runs(seen.app)).toContainText("Signed by olivia.eth");
    await expect(list(seen.app)).toHaveValue("");
  });

  test("proposes again a minute after a window that closed without a word", async ({
    app: devnet,
    inSafe,
  }) => {
    const seen = await inSafe({ threshold: 2, speed: 20 });
    await devnet.run(seen.safe.batchNext);
    await list(seen.app).fill(LIST);
    await propose(seen.app).click();
    await seen.app.getByRole("button", { name: "The window is gone" }).click();
    await propose(seen.app).click();
    await expect(seen.app.getByRole("status")).toContainText("opens within a minute");
    await press(seen, "Sign");
    await expect(runs(seen.app)).toHaveCount(1);
    await expect(runs(seen.app)).toContainText("Signed by olivia.eth");
  });

  test("waits for a Safe that is slow to answer", async ({ inSafe }) => {
    const seen = await inSafe({ threshold: 2, silentFor: 4_000 });
    await expect(seen.app.getByText("Looking for your Safe")).toBeVisible();
    await proposed(seen);
    await expect(runs(seen.app)).toContainText("Signed by olivia.eth");
  });

  for (const [button, says] of [
    ["Refuse", "The owners refused it, or executed something else in its place"],
    ["Execute, and fail", "Failed, in 0x"],
  ] as const) {
    test(`says it was not paid, and starts again: ${button}`, async ({ app: devnet, inSafe }) => {
      const olivia = await inSafe({ threshold: 2 });
      await proposed(olivia);
      await expect(runs(olivia.app)).toContainText("Signed by olivia.eth");
      const omar = await olivia.another();
      await expect(runs(omar.app)).toContainText("Signed by olivia.eth");
      if (button === "Execute, and fail") await press(omar, /^Sign as 0x9965/);
      await press(omar, button);
      // What took the place of a run is believed ten blocks later.
      await expect(omar.page.getByLabel("Queue").getByRole("article")).toHaveCount(0);
      await devnet.run(Anvil.mine(11));
      for (const { app } of [olivia, omar]) {
        await expect(runs(app)).toContainText(says);
        await expect(runs(app)).toContainText("Nobody was paid");
      }
      await runs(omar.app).getByRole("button", { name: "Start again" }).click();
      await expect(propose(omar.app)).toHaveText(`Propose ${TITLE}`);
    });
  }

  test("asks nothing of who is no owner", async ({ inSafe }) => {
    const { app } = await inSafe({ threshold: 2, readOnly: true });
    await expect(app.getByText("You are no owner of this Safe")).toBeVisible();
    await expect(list(app)).toHaveCount(0);
  });

  test("shows a run of this visit when Safe's service is away", async ({ inSafe }) => {
    const seen = await inSafe({ threshold: 2, service: () => ({ status: 503 }) });
    await expect(seen.app.getByText("Safe does not say what is in its queue")).toBeVisible();
    await proposed(seen);
    await expect(runs(seen.app)).toContainText("Signed by olivia.eth");
  });

  test("proposes 80 payments at once", async ({ inSafe }) => {
    const seen = await inSafe({ threshold: 2 });
    const lines = Array.from({ length: 80 }, (_, index) => {
      const to = `0x${(index + 1).toString(16).padStart(40, "a")}`;
      return `${to}, 1.5, Invoice ${index}`;
    });
    await proposed(seen, lines.join("\n"));
    await expect(runs(seen.app)).toHaveAccessibleName("80 payments: 120 USDC");
    await press(seen, /^Sign as 0x9965/);
    await press(seen, "Execute");
    await expect(runs(seen.app)).toContainText("Paid, in 0x");
  });
});
