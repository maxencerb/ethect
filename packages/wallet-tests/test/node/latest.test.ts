/** What the night says of a wallet with a newer version. No request leaves the test. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { type Get, news } from "../../src/latest.ts";

const tested = (file: string) =>
  (
    JSON.parse(readFileSync(new URL(`../../results/${file}.json`, import.meta.url), "utf8")) as {
      readonly version: string;
    }
  ).version;

const versions = {
  "AmbireTech/extension": tested("ambire"),
  "MetaMask/metamask-extension": tested("metamask"),
  "RabbyHub/Rabby": tested("rabby"),
  store: tested("rainbow"),
};

/** GitHub and the store, as they answer. */
const serving =
  (changed: Partial<Record<keyof typeof versions, string>>): Get =>
  async (url) => {
    const all = { ...versions, ...changed };
    const { host, pathname } = new URL(url);
    if (host === "clients2.google.com")
      return `<?xml version="1.0" encoding="UTF-8"?><gupdate protocol="2.0"><app appid="opfgelmcmbiajamepnmloijbpoleiama" status="ok"><updatecheck codebase="https://example.com/a.crx" size="1" status="ok" version="${all.store}"/></app></gupdate>`;
    const repository = /^\/repos\/(.+)\/releases\/latest$/.exec(pathname)![1] as keyof typeof all;
    return JSON.stringify({ tag_name: `v${all[repository]}` });
  };

describe("The night, on the versions of the wallets", () => {
  it("says nothing when the tests run the latest", async () => {
    expect(await news(serving({}))).toEqual([]);
  });

  it("says which wallet has a newer one, and where to raise it", async () => {
    expect(await news(serving({ store: "99.0.1", "RabbyHub/Rabby": "99.10.0" }))).toEqual([
      `- **Rabby Wallet 99.10.0** is out, and the tests run ${versions["RabbyHub/Rabby"]}: raise it in \`packages/wallet-tests/src/extension/wallets/rabby.ts\``,
      `- **Rainbow 99.0.1** is out, and the tests run ${versions.store}: raise it in \`packages/wallet-tests/src/extension/wallets/rainbow.ts\``,
    ]);
  });

  it("compares numbers, and not letters", async () => {
    const [major, minor, patch] = versions["RabbyHub/Rabby"].split(".").map(Number);
    const at = (last: number) => news(serving({ "RabbyHub/Rabby": `${major}.${minor}.${last}` }));
    expect(await at(patch! * 10)).toHaveLength(1);
    expect(await at(9)).toEqual([]);
  });

  it("takes a version with a zero more for the same one", async () => {
    expect(await news(serving({ store: `${versions.store}.0` }))).toEqual([]);
  });

  it("says who did not answer, and goes on with the others", async () => {
    const get: Get = (url) =>
      url.includes("google")
        ? Promise.reject(new Error("503"))
        : serving({ "AmbireTech/extension": "99.0.0" })(url);
    const lines = await news(get);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("**Ambire 99.0.0** is out");
    expect(lines[1]).toBe("- **Rainbow**: its latest version could not be read");
  });

  it("writes nothing that is no version", async () => {
    const hostile = "1.0.0 @someone](https://example.com)";
    expect(await news(serving({ "RabbyHub/Rabby": hostile, store: "" }))).toEqual([
      "- **Rabby Wallet**: its latest version could not be read",
      "- **Rainbow**: its latest version could not be read",
    ]);
  });
});
