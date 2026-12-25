// @ts-check
// The addresses a page had before, and where its content is now. A page that moves, or that another
// one takes in, leaves its address here: packages, READMEs and other sites link to it.
//
// The build writes them in `dist/_redirects`, which Cloudflare reads. They are not given to Astro:
// it would make a page of each, and the check of the links would take a link to an old address
// for a good one. A link of the site goes to the new address.
import { access, writeFile } from "node:fs/promises";

/** From a page to a page, written as the slugs of the sidebar are. */
export const redirects = {
  "concepts/connection-lifecycle": "reference/transport/reconnecting",
  "guides/cache-rules": "reference/call/caching",
  "guides/custom-transports": "reference/transport/from-layer",
  "guides/errors-across": "guides/errors",
  "guides/hydrate": "guides/ssr",
  "guides/inside-a-wallet": "guides/wallet-selection",
  "guides/names": "guides/ens-lookup",
  "guides/reading": "guides/contracts",
  "guides/seed-phrases": "guides/keys",
  "guides/walletconnect": "walletconnect/guides/connect",
  "guides/walletconnect-wallet": "walletconnect/guides/wallet",
  "guides/wallets": "rpc/guides/wallets",
  "guides/write-contract": "guides/transactions",
  "reference/delegation/of": "reference/delegation/get",
  "reference/erc4337/user-operation/refused": "reference/erc4337/user-operation/reason-of",
  "reference/err/is": "reference/err/is-err",
  "reference/errors/abi-error": "reference/abi/error",
  "reference/ev/is": "reference/ev/is-ev",
  "reference/fn/decode": "reference/fn/decode-output",
  "reference/fn/encode": "reference/fn/encode-call",
  "reference/fn/is": "reference/fn/is-fn",
  "reference/signing": "reference/sign-only",
  "reference/signing/connected": "reference/sign-only/connected",
  "reference/signing/from-sign": "reference/sign-only/from-sign",
  "reference/signing/make": "reference/sign-only/make",
  "reference/signing/private-key": "reference/sign-only/private-key",
  "reference/signing/wallet": "reference/sign-only/wallet",
};

/** @param {URL} file */
const exists = (file) =>
  access(file).then(
    () => true,
    () => false,
  );

/** @returns {import('astro').AstroIntegration} */
export const oldAddresses = () => ({
  name: "ethect:redirects",
  hooks: {
    "astro:build:done": async ({ dir, logger }) => {
      const lines = [];
      for (const [from, to] of Object.entries(redirects)) {
        if (await exists(new URL(`${from}/index.html`, dir)))
          throw new Error(`redirects.mjs: there is a page at /${from}/. Take its redirect away.`);
        if (!(await exists(new URL(`${to}/index.html`, dir))))
          throw new Error(`redirects.mjs: /${from}/ goes to /${to}/, and there is no such page.`);
        // The fragment stays: a browser puts it on the new address.
        lines.push(`/${from}/ /${to}/ 301`, `/${from} /${to}/ 301`, `/${from}.md /${to}.md 301`);
      }
      await writeFile(new URL("_redirects", dir), `${lines.join("\n")}\n`);
      logger.info(`${Object.keys(redirects).length} old addresses in _redirects`);
    },
  },
});
