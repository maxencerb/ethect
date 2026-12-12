// @ts-check
// The one place the site's addresses and its one-line pitch are written down. `astro.config.mjs`,
// the hero, the header and the llms outputs all import from here.

/**
 * Where the site is served. Its hostname is also the one in the `domains` entry of
 * `cloudflare.config.ts`.
 */
export const SITE_URL = "https://ethect.dev";

/** The GitHub repository, as `packages/core/package.json` names it. */
export const REPO_URL = "https://github.com/maxencerb/ethect";

/** The author's website, linked from the landing page's footer. */
export const AUTHOR_URL = "https://maxencerb.com";

/** The package on npm. */
export const PACKAGE_NAME = "@ethect/core";
export const NPM_URL = `https://www.npmjs.com/package/${PACKAGE_NAME}`;

/** The site's title: the text wordmark. */
export const SITE_TITLE = "ethect";

/** The default page description (social cards, search results). */
export const SITE_DESCRIPTION =
  "A viem alternative built on Effect, with a near zero-dependency state of mind: contracts, calls, transactions, events and wallets over HTTP, WebSocket, IPC and EIP-1193, with errors as values and every JSON-RPC method as a typed function.";
