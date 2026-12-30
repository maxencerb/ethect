/** "Make it yours": it changes the button at the top of the page. */
import { describe } from "vite-plus/test";
import { type App, expect } from "@ethect/examples-devnet/browser";
import { connect, press, reloadWithoutScript, test } from "./app.ts";

const PLAIN = `<style>
  :root {
    color-scheme: light dark;
  }
</style>

<ethect-wallet></ethect-wallet>`;

const partsOf = (page: App["page"]) => ({
  button: page.locator("header").getByRole("button", { name: "Connect wallet" }),
  code: page.locator(".yours pre"),
  radio: (name: string, exact = false) => page.getByRole("radio", { name, exact }),
  box: (name: string) => page.getByRole("checkbox", { name }),
});

describe.concurrent("make it yours", () => {
  test("changes the button at once, gives the code of it, and is kept for the next visit", async ({
    app,
  }) => {
    const { page } = app;
    const { button, code, radio } = partsOf(page);
    await expect(code).toHaveText(PLAIN);
    await radio("Teal").check();
    await radio("Sharp").check();
    await radio("None").check();
    await expect(button).toHaveCSS("background-color", "rgb(15, 118, 110)");
    await expect(button).toHaveCSS("border-radius", "4px");
    await expect(code).toContainText("--ethect-accent: #0f766e;");
    await expect(code).toContainText('<ethect-wallet network-button="false"></ethect-wallet>');

    // The server draws the next visit with it, and the cookie never goes over http.
    const cookies = await page.context().cookies();
    expect(cookies.find(({ name }) => name === "look")).toMatchObject({ secure: true });
    const runScript = await reloadWithoutScript(page);
    await expect(button).toHaveCSS("background-color", "rgb(15, 118, 110)");
    await expect(radio("Teal")).toBeChecked();
    await expect(radio("None")).toBeChecked();

    await runScript();
    await press(page, "As it comes");
    await expect(button).toHaveCSS("background-color", "rgb(99, 62, 231)");
    await expect(code).toHaveText(PLAIN);
  });

  test("keeps all that is picked before the script has run", async ({ app: { page } }) => {
    const { button, radio } = partsOf(page);
    const runScript = await reloadWithoutScript(page);
    await radio("Teal").check();
    await radio("Sharp").check();
    await runScript();
    await expect(button).toHaveCSS("background-color", "rgb(15, 118, 110)");
    await expect(button).toHaveCSS("border-radius", "4px");
  });

  test("shows of an account what one picks, and one thing at least", async ({ app }) => {
    const { page } = app;
    const { box } = partsOf(page);
    await connect(app);
    const account = page.locator("header").getByRole("button", { name: "0x7099…79C8" });
    await expect(account).not.toContainText("ETH");
    await box("Balance").check();
    await expect(account).toContainText("ETH");
    await box("Picture").uncheck();
    await expect(account.locator("img")).toHaveCount(0);
    await box("Balance").uncheck();
    await expect(box("Name")).toBeDisabled();
    await expect(account).toBeVisible();
  });

  test("has the network as an icon, with its name, or not at all", async ({ app }) => {
    const { page } = app;
    const { code, radio } = partsOf(page);
    await connect(app);
    const network = page.locator("header").getByRole("button", { name: "First chain" });
    await expect(network).toHaveCSS("width", "48px");
    await radio("Icon and name").check();
    await expect(network.locator("bdi")).toHaveText("First chain");
    await expect(code).toContainText('<ethect-wallet network-button="name"></ethect-wallet>');
    await radio("None").check();
    await expect(network).toHaveCount(0);
    await radio("Icon", true).check();
    await expect(network).toBeVisible();
    await expect(code).toHaveText(PLAIN);
  });

  test("takes a colour of one's own", async ({ app }) => {
    const { button, code } = partsOf(app.page);
    await app.page.getByLabel("Your own").fill("#ff8800");
    await expect(button).toHaveCSS("background-color", "rgb(255, 136, 0)");
    await expect(code).toContainText("--ethect-accent: #ff8800;");
  });
});
