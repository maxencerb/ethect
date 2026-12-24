import { Chain } from "@ethect/core";
import { anvil, base, mainnet } from "@ethect/core/chains";

// `vp dev` runs on two local chains with ids of their own: what a wallet signs for them is worth
// nothing on the real ones. They have the contracts of Base, at the same addresses.
const localEthereum = Chain.make({ ...anvil, name: "Local Ethereum" });
const localBase = Chain.make({
  ...anvil,
  id: 31_338,
  name: "Local Base",
  rpc: { http: ["http://127.0.0.1:9545"] },
  sourceId: localEthereum.id,
  opStack: base.opStack,
});

const isLocal = import.meta.env?.DEV !== false;

/** The two sides of the bridge. For another chain of the OP Stack, change `base` here. */
export const ethereum = isLocal ? localEthereum : mainnet;
export const l2: Chain.OpStack = isLocal ? localBase : base;

/** What a step usually takes, in words, until the contracts say more. For Base, December 2026. */
export const USUAL = {
  block: "less than a minute",
  crossing: "1 to 3 minutes",
  claim: "about an hour",
  challenge: "about 5 days",
};

/** The gas of the last two steps of a withdrawal, a little more than what they take. */
export const GAS = { prove: 430_000n, finish: 320_000n };

/** How often a page that is left open asks where a withdrawal stands. */
export const PACE = isLocal ? "1 second" : "1 minute";
