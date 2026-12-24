/** What the two standard bridges share, the one of the L1 and the one of the L2. */
import { address, bytes } from "../abi/types/hex.ts";
import { uint256, uint32 } from "../abi/types/integers.ts";
import { map } from "../abi/types/map.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";

/**
 * The gas the interfaces of the bridges buy on the other chain for ether: enough for a transfer.
 */
export const TRANSFER_GAS = 100_000n;

/** What they buy for a token: enough to mint one, or to release it. */
export const TOKEN_GAS = 200_000n;

/** An amount of gas, a `bigint` as everywhere else. The bridges hold it in 32 bits. */
const gas = uint32.pipe(map({ decode: BigInt, encode: Number }));

/** Takes a token here, and gives its token on the other chain to `to`. */
export const bridgeERC20To = Fn.nonpayable<
  [localToken: _, remoteToken: _, to: _, amount: _, minGasLimit: _, extraData: _]
>()("bridgeERC20To", { inputs: [address, address, address, uint256, gas, bytes] });

/** Takes a token of the L2, which knows its token on the L1, and gives that one to `to`. */
export const withdrawTo = Fn.payable<
  [l2Token: _, to: _, amount: _, minGasLimit: _, extraData: _]
>()("withdrawTo", { inputs: [address, address, uint256, gas, bytes] });
