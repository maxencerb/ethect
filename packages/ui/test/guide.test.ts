/**
 * The guide "Draw your own" shows the files of a page that the tests of a browser run,
 * `test/browser/pages/own`: neither changes without the other.
 */
import { existsSync, readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import { format } from "vite-plus/fmt";

const page = new URL("./browser/pages/own/", import.meta.url);
const guide = readFileSync(
  new URL("../../../apps/docs/src/content/docs/ui/guides/your-own.mdx", import.meta.url),
  "utf8",
);

/** The code in one form, whatever its width, with imports that name no extension. */
const shown = async (name: string, code: string) => {
  const formatted = await format(name, code.replaceAll(/\.tsx?";/g, '";'), { printWidth: 80 });
  return formatted.code.replaceAll(/\s+/g, " ").replaceAll(/ ?([().?]) ?|, ?(?=[)\]}])/g, "$1");
};

const fences = [...guide.matchAll(/^```\w+ title="([^"]+)"\n([^]*?)^```$/gm)].flatMap(
  ([, name = "", code = ""]) => (existsSync(new URL(name, page)) ? [{ name, code }] : []),
);

describe("the guide to a button of your own", () => {
  it("shows every file of the page", () => {
    const names = fences.map(({ name }) => name).sort();
    assert.deepStrictEqual(names, [
      "Account.ts",
      "Code.ts",
      "MyWallet.ts",
      "Networks.ts",
      "Picker.tsx",
      "SignIn.tsx",
      "Waiting.ts",
      "Wallets.ts",
      "Welcome.ts",
      "my-wallet.css",
      "runtime.ts",
      "ui.ts",
    ]);
  });

  // the page of the tests has wallets that are made up, at `runtime.ts`
  it.each(fences.filter(({ name }) => name !== "runtime.ts"))(
    "has $name as the tests run it",
    async ({ code, name }) => {
      const tested = readFileSync(new URL(name, page), "utf8");
      assert.strictEqual(await shown(name, code), await shown(name, tested));
    },
  );
});
