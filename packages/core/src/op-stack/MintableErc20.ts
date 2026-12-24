/**
 * OptimismMintableERC20, a token the bridge mints on the L2 for one that is locked on the L1.
 * Only what it adds to an ERC-20 is here: `Erc20(token)` has the rest.
 *
 * The first tokens of the stack have the same two functions under other names, `l1Token()` and
 * `l2Bridge()`, and no others: USDT and WBTC on OP Mainnet. Both are asked, in one request, and
 * the one the token has answers.
 */
import { address } from "../abi/types/hex.ts";
import * as Contract from "../contract/Contract.ts";
import * as Fn from "../contract/Fn.ts";

const says = <const Name extends string>(name: Name) =>
  Fn.view()(name, { inputs: [], output: address });

/** The token it stands for on the other chain. It never changes: asked once, and kept for good. */
export const remoteToken = Fn.firstOf([says("remoteToken"), says("l1Token")], {
  cache: { timeToLive: "Infinity" },
});

/** The bridge that mints it. It never changes: asked once, and kept for good. */
export const bridge = Fn.firstOf([says("bridge"), says("l2Bridge")], {
  cache: { timeToLive: "Infinity" },
});

/** The token, as one contract: `MintableErc20(token).remoteToken()`. */
export const MintableErc20 = Contract.make({ remoteToken, bridge });
