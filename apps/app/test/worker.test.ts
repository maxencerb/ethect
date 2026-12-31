/**
 * The page as it is deployed: its build, in the runtime of Cloudflare Workers. Nothing leaves the
 * machine: the test answers for the list of wallets, and refuses all the rest.
 */
import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { createBuilder, preview } from "vite-plus";
import { beforeAll, describe, vi } from "vite-plus/test";
import { Abi, Address, Fn, Signer, SignOnly } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { TestSigner } from "@ethect/core/testing";
import { type App, expect, newContext, pageTest } from "@ethect/examples-devnet/browser";
import { TEXT } from "../src/programs/sign.ts";
import { action, ASK, press, reloadWithoutScript, said, SIGN, SIGNED, still } from "./app.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const [ALICE, BOB] = TestSigner.accounts;

let url = "";
beforeAll(async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VITE_REOWN_PROJECT_ID", "of-a-test");
  // the preview asks Cloudflare for an example of `request.cf`, which the page does not read
  vi.stubEnv("CLOUDFLARE_CF_FETCH_ENABLED", "false");
  await (await createBuilder({ root, logLevel: "error" })).buildApp();
  const server = await preview({ root, logLevel: "error", preview: { port: 0 } });
  url = server.resolvedUrls!.local[0]!;
  return async () => {
    await server.close();
    await rm(`${root}.cloudflare/output`, { recursive: true }); // nobody deploys the build of a test
  };
}, 120_000);

type Page = App["page"];

/** Runs in the page: an extension that knows the page, on Base. */
const extension = ({
  address,
  signature,
  name = "Test wallet",
}: {
  address: string;
  signature: string;
  name?: string;
}) => {
  const answers: Record<string, unknown> = {
    eth_accounts: [address],
    eth_requestAccounts: [address],
    eth_chainId: "0x2105",
    personal_sign: signature,
    wallet_getCapabilities: {
      "0x2105": { atomic: { status: "supported" }, paymasterService: { supported: true } },
      "0x1": { atomic: { status: "ready" } },
    },
  };
  const detail = {
    info: { uuid: name, name, icon: "data:,", rdns: name },
    provider: {
      request: async ({ method }: { method: string }) => answers[method],
      on: () => {},
      removeListener: () => {},
    },
  };
  const announce = () => dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
  addEventListener("eip6963:requestProvider", announce);
  announce();
};

const test = pageTest(root)
  /** The hosts that the page wanted to ask. */
  .extend("asked", (): Array<string> => [])
  /** What the policy of the page refused: nothing, unless the test takes it out. */
  .extend("refused", (): Array<string> => [])
  .extend("built", async ({ asked, browser, refused }, { onCleanup }): Promise<Page> => {
    const context = await newContext(browser, { ...still, baseURL: url });
    onCleanup(async () => {
      await context.close();
      expect(refused).toEqual([]);
    });
    context.on("console", (message) => {
      if (message.text().includes("Content Security Policy")) refused.push(message.text());
    });
    await context.route(
      (to) => to.origin !== new URL(url).origin,
      async (route) => {
        asked.push(new URL(route.request().url()).host);
        await route.abort();
      },
    );
    // `route` does not see a socket.
    await context.routeWebSocket(/^wss:/, async (socket) => {
      asked.push(new URL(socket.url()).host);
      await socket.close();
    });
    const signature = await Effect.runPromise(
      Signer.signMessage(TEXT).pipe(Effect.provide(SignOnly.privateKey(TestSigner.keys[0]))),
    );
    await context.addInitScript(extension, { address: ALICE, signature });
    return context.newPage();
  });

/** Where everything of the page is, its header first. */
const places = (page: Page) =>
  page.evaluate(() => {
    scrollTo({ top: 0, behavior: "instant" }); // a reload keeps where it was
    const things =
      "header :is(a, button, bdi, img, svg), h1, h2, h3, aside, article, fieldset, pre";
    return [...document.querySelectorAll(things)].map((thing) => {
      const { x, y, width, height } = thing.getBoundingClientRect();
      return { thing: `${thing.tagName} ${thing.className}`, x, y, width, height };
    });
  });

const ORIGINS = [
  "https://mainnet.base.org",
  "wss://relay.walletconnect.org",
  "https://explorer-api.walletconnect.com",
];

describe("the Worker", () => {
  test("sends the page with its policy, and what Safe{Wallet} reads before", async () => {
    const page = await fetch(url);
    const policy = page.headers.get("content-security-policy")!;
    for (const origin of ORIGINS) expect(policy).toContain(origin);
    expect(policy).toContain("frame-ancestors https://app.safe.global");
    expect(policy).not.toContain("unsafe");
    expect(page.headers.get("cross-origin-opener-policy")).toBe("same-origin-allow-popups");
    const permissions = page.headers.get("permissions-policy")!;
    for (const closed of ["camera", "microphone", "geolocation", "payment"])
      expect(permissions).toContain(`${closed}=()`);
    expect(permissions).not.toContain("publickey-credentials"); // the passkey needs it

    const manifest = await fetch(new URL("manifest.json", url));
    expect(manifest.headers.get("access-control-allow-origin")).toBe("*");
    expect(manifest.headers.get("x-content-type-options")).toBe("nosniff");
    const { iconPath, name } = await manifest.json();
    expect(name).toBe("ethect");
    const icon = await fetch(new URL(iconPath, url));
    expect(icon.headers.get("access-control-allow-origin")).toBe("*");
    expect(icon.headers.get("content-type")).toContain("image/svg+xml");
  });

  test("runs the script in its head, and no other one that is written into it", async ({
    built: page,
    refused,
  }) => {
    await page.goto("/");
    const runScript = await reloadWithoutScript(page);
    await press(page, "Connect wallet"); // the script in the head keeps it
    await runScript();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(page.addScriptTag({ content: "document.title = ''" })).rejects.toThrow();
    await expect.poll(() => refused.splice(0)).toHaveLength(1);
  });

  test("has its colours, in the light and in the dark", async ({ built: page }) => {
    // Written with `light-dark()`, which a build for older browsers takes apart.
    const paper = page.locator("body");
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    await expect(paper).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(paper).toHaveCSS("background-color", "rgb(16, 16, 33)");
  });

  test("moves at its top, and stands still for who asks for less motion", async ({
    built: page,
  }) => {
    await page.goto("/");
    const moving = () => page.evaluate(() => document.getAnimations().length);
    expect(await moving()).toBe(0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    expect(await moving()).toBeGreaterThan(0);

    // The page names each part of the drawing, and so do its styles.
    const parts = await page.locator(".landscape use").evaluateAll((uses) =>
      uses.map((part) => ({
        name: part.getAttribute("class"),
        isDrawn: part.getBoundingClientRect().width > 0,
        isMoving: part.getAnimations().length > 0,
      })),
    );
    expect(parts.filter(({ isDrawn }) => !isDrawn)).toEqual([]);
    expect(parts.filter(({ isMoving }) => !isMoving).map(({ name }) => name)).toEqual(["ridges"]);

    // The little mountain jumps for a wallet.
    const jump = page.evaluate(
      () =>
        new Promise<void>((jumped) =>
          addEventListener("animationstart", ({ animationName }) => {
            if (animationName === "celebrate") jumped();
          }),
        ),
    );
    await press(page, "Connect wallet");
    await page.getByRole("dialog").getByRole("button", { name: "Test wallet" }).click();
    await jump;
  });

  test("says who signed", async ({ built: page }) => {
    await page.goto("/");
    await press(page, "Sign it");
    await page.getByRole("dialog").getByRole("button", { name: "Test wallet" }).click();
    await expect(said(page, SIGN)).toHaveText(SIGNED);
  });

  test("asks the network of a smart account who signed", async ({ built: page }) => {
    // A passkey signs so for an account that is not on its chain yet (ERC-6492).
    const signature = `0x${"00".repeat(32)}${"6492".repeat(16)}`;
    await page.addInitScript(extension, { address: BOB, signature, name: "Smart wallet" });
    const answers = { eth_chainId: "0x2105", eth_getCode: "0x", eth_call: "0x01" };
    await page.route(base.rpc.http[0]!, (route) => {
      const { id, method } = route.request().postDataJSON();
      const result = answers[method as keyof typeof answers];
      return route.fulfill({ json: { jsonrpc: "2.0", id, result } });
    });
    await page.goto("/");
    await press(page, "Sign it");
    await page.getByRole("dialog").getByRole("button", { name: "Smart wallet" }).click();
    await expect(said(page, SIGN)).toHaveText(SIGNED);
  });

  test("says what the wallet can do on each network", async ({ built: page }) => {
    await page.goto("/");
    await press(page, "Ask it");
    await page.getByRole("dialog").getByRole("button", { name: "Test wallet" }).click();
    await expect(said(page, ASK)).toHaveText("Test wallet says:");
    await expect(action(page, ASK).getByRole("listitem")).toHaveText([
      'BaseSeveral steps with one approval.atomic {"status":"supported"}paymasterService {"supported":true}',
      'EthereumSeveral steps with one approval, once you let it upgrade your account.atomic {"status":"ready"}',
      "Base SepoliaOne approval for each step.",
      "SepoliaOne approval for each step.",
    ]);
  });

  test("calls an account by its name in ENS", async ({ asked, built: page }) => {
    // Whoever the node of Ethereum is asked for is alice.eth.
    const reverse = Fn.view("reverse", {
      outputs: { name: Abi.string, resolver: Abi.address, reverseResolver: Abi.address },
    });
    const nobody = Address.zero;
    const alice = { name: "alice.eth", resolver: nobody, reverseResolver: nobody };
    const named = await Effect.runPromise(Fn.encodeOutput(reverse, alice));
    await page.route(mainnet.rpc.http[0]!, (route) => {
      const { id, method } = route.request().postDataJSON();
      const result = method === "eth_chainId" ? "0x1" : named;
      return route.fulfill({ json: { jsonrpc: "2.0", id, result } });
    });
    await page.goto("/");
    await press(page, "Connect wallet");
    await page.getByRole("dialog").getByRole("button", { name: "Test wallet" }).click();
    await expect(page.locator("header").getByRole("button", { name: "alice.eth" })).toBeVisible();
    expect(asked).toEqual([]);
  });

  test("has hundreds of wallets more, and its list works without them", async ({
    asked,
    built: page,
  }) => {
    await page.goto("/");
    await press(page, "Connect wallet");
    const list = page.getByRole("dialog");
    await list.getByRole("button", { name: "All wallets" }).click();
    // Nobody answers for it.
    await expect(list).toContainText("The other wallets could not be loaded.");
    await expect(list.getByRole("button", { name: "Test wallet" })).toBeVisible();
    await expect(list.getByRole("button", { name: "MetaMask" })).toBeVisible();
    expect(asked).toEqual(["explorer-api.walletconnect.com"]);

    const listing = { name: "Far Wallet", mobile: { universal: "https://far.example" } };
    await page.route("https://explorer-api.walletconnect.com/**", (route) =>
      route.fulfill({ json: { listings: { far: { id: "far", ...listing } }, count: 1 } }),
    );
    await list.getByRole("button", { name: "Try again" }).click();
    await list.getByRole("button", { name: "Far Wallet" }).click();
    await expect(page.getByRole("dialog", { name: "Scan with Far Wallet" })).toBeVisible();
    // The relay is asked for a phone, and not before.
    await expect.poll(() => asked).toContain("relay.walletconnect.org");
  });

  for (const width of [1280, 390, 320]) {
    test(`${width} px: stays where it is as the browser takes it over`, async ({ built: page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      await press(page, "Connect wallet");
      await page.getByRole("dialog").getByRole("button", { name: "Test wallet" }).click();
      const account = page.locator("header").getByRole("button", { name: "0xf39F…2266" });
      await expect(account).toBeVisible();

      const runScript = await reloadWithoutScript(page);
      await expect(account).toContainText("Checking your wallet");
      const drawn = await places(page);
      // A scrollbar takes room of its own on some systems: nothing is wider than what is left.
      const over = await page.evaluate(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.getBoundingClientRect().width;
      });
      expect(over).toBe(0);

      await runScript();
      await expect(account).not.toContainText("Checking your wallet");
      expect(await places(page)).toEqual(drawn);
    });
  }
});
