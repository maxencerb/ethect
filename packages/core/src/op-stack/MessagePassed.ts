import { bytes32 } from "../abi/types/fixedBytes.ts";
import { address, bytes } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint256 } from "../abi/types/integers.ts";
import * as Ev from "../contract/Ev.ts";

/**
 * The event of the L2 for each withdrawal that is started. `Ev.logs` finds with it those whose hash
 * was lost, and `Withdrawal.of` reads them. `sender` is the account that sent ether. For a token, and
 * for ether over the bridge, it is the messenger of the L2, whoever started it:
 * `Withdrawal.describe` says who.
 */
export const MessagePassed = Ev.make("MessagePassed", {
  nonce: indexed(uint256),
  sender: indexed(address),
  target: indexed(address),
  value: uint256,
  gasLimit: uint256,
  data: bytes,
  withdrawalHash: bytes32,
});
