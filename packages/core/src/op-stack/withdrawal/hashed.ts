/** The hash both chains know a withdrawal by, which is that of its message. */
import { Result } from "effect";
import { encodeParameters } from "../../abi/codec/parameters.ts";
import { address, bytes } from "../../abi/types/hex.ts";
import { uint256 } from "../../abi/types/integers.ts";
import * as Hash from "../../primitives/Hash.ts";
import type { Withdrawal } from "../Withdrawal.ts";

/** What the L2 hashes: the message alone, and none of where it was started. */
const MESSAGE = [uint256, address, address, uint256, uint256, bytes];

/**
 * Whether the hash is the one of the message: one that was edited, or that a node put under another
 * hash, is no withdrawal of the L2.
 */
export const isItsHash = ({
  nonce,
  sender,
  target,
  value,
  gasLimit,
  data,
  hash,
}: Withdrawal): boolean =>
  Result.match(encodeParameters(MESSAGE, [nonce, sender, target, value, gasLimit, data]), {
    onFailure: () => false,
    onSuccess: (message) => Hash.keccak256(message) === hash,
  });
