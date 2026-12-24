/**
 * OptimismMintableERC20, a token the bridge mints on the L2 for one that is locked on the L1.
 * Only what it adds to an ERC-20 is here: `Erc20(token)` has the rest.
 */
import { address } from "../abi/types/hex.ts";
import * as Contract from "../contract/Contract.ts";
import * as Fn from "../contract/Fn.ts";

/** The token it stands for on the other chain. It never changes: asked once, and kept for good. */
export const remoteToken = Fn.view()("remoteToken", {
  inputs: [],
  output: address,
  cache: { timeToLive: "Infinity" },
});

/** The bridge that mints it. It never changes: asked once, and kept for good. */
export const bridge = Fn.view()("bridge", {
  inputs: [],
  output: address,
  cache: { timeToLive: "Infinity" },
});

/** The token, as one contract: `MintableErc20(token).remoteToken()`. */
export const MintableErc20 = Contract.make({ remoteToken, bridge });
