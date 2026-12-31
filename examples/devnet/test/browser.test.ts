import { chromium } from "playwright";
import { expect, it } from "vite-plus/test";
import { refused } from "../../../packages/core/test/harness/offline.ts";
import { newContext } from "../src/browser.ts";

it("a page that asks another machine gets no answer, and its test is told", async () => {
  const browser = await chromium.launch();
  try {
    const page = await (await newContext(browser)).newPage();
    const answered = await page.evaluate(async () => {
      const asked = fetch("https://node.invalid/").then(
        () => true,
        () => false,
      );
      const opened = new Promise((resolve) => {
        new WebSocket("wss://relay.invalid/").addEventListener("close", resolve);
      });
      return Promise.all([asked, opened.then(() => false)]);
    });
    expect(answered).toEqual([false, false]);
    // which of the two goes out first is for the browser
    expect(new Set(refused.splice(0).map(({ message }) => message.split(",")[0]))).toEqual(
      new Set(["A test asked node.invalid", "A test asked relay.invalid"]),
    );
  } finally {
    await browser.close();
  }
});
